//! The connections a host gives nodes: src/renderer/engine/connection.ts, and the handles of
//! services/connections/ConnectionHandle.ts.
//!
//! In the TypeScript a node asks `ctx.connection()` for a handle onto an adapter the connections
//! store holds, and the adapter pushes: it calls the node's listener when a message arrives, and
//! settles a publish's promise later. Here the host is a [`Net`] and the node pulls: each frame
//! it takes what its listener kept and asks which of its publishes settled, before it does
//! anything else, so it sees what the TypeScript listener had received by then. A recorded host
//! (the replay) delivers what arrived between two frames before the second; a live one, whatever
//! arrived since the node last took.
//!
//! The capability gate of `resolveConnectionHandle` is left out: it gates community nodes, and
//! only built-in nodes run natively.

use std::collections::HashMap;

use latch_value::Value;

use crate::shared::Shared;

/// `ConnectionStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    Error,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Disconnected => "disconnected",
            Status::Connecting => "connecting",
            Status::Connected => "connected",
            Status::Reconnecting => "reconnecting",
            Status::Error => "error",
        }
    }

    pub fn parse(s: &str) -> Option<Status> {
        Some(match s {
            "disconnected" => Status::Disconnected,
            "connecting" => Status::Connecting,
            "connected" => Status::Connected,
            "reconnecting" => Status::Reconnecting,
            "error" => Status::Error,
            _ => return None,
        })
    }
}

/// The host's connections: the connections store.
pub trait Net: Send {
    /// Connection `id` (`store.getAdapter(id)`), if the host has one by that id.
    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection>;
}

/// A host with no connections: every lookup finds none, as in a flow without any.
#[derive(Debug, Default)]
pub struct NoNet;

impl Net for NoNet {
    fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
        None
    }
}

/// One connection: an adapter, as its handle shows it.
pub trait Connection {
    /// `adapter.protocol`: `"mqtt"`, `"websocket"`, `"http"`…
    fn protocol(&self) -> &str;
    fn status(&self) -> Status;
    /// `adapter.canConnect?.() ?? true`: false while it is dialling or reconnecting on its own.
    fn can_connect(&self) -> bool {
        true
    }
    /// `store.connect(id)`, which carries on in the background.
    fn dial(&mut self);
    /// Its MQTT handle, if it is an MQTT connection.
    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        None
    }
}

/// A listener a node registered (`onMessage`), and the messages it has kept.
pub type Listener = u64;
/// A publish, until it settles.
pub type Ticket = u64;

/// A message as an adapter hands it to a listener: `{ topic?, data }`.
#[derive(Debug, Clone, PartialEq)]
pub struct Message {
    pub topic: Option<String>,
    pub data: Value,
}

/// How a publish settled: in order of settling (`seq`), sent, or refused with the error's message.
#[derive(Debug, Clone, PartialEq)]
pub struct Settled {
    pub seq: u64,
    pub result: Result<(), String>,
}

/// `MqttHandle`. QoS travels as the node read it (a select's value), for the host to read.
pub trait Mqtt {
    fn subscribe(&mut self, topic: &str, qos: &Value);
    fn unsubscribe(&mut self, topic: &str);
    /// `onMessage(cb)`: from now on, each message that arrives is kept for the listener.
    fn listen(&mut self) -> Listener;
    /// The function `onMessage` returned: the listener keeps nothing more.
    fn unlisten(&mut self, listener: Listener);
    /// What the listener kept since it was last asked, in order of arrival.
    fn take(&mut self, listener: Listener) -> Vec<Message>;
    /// `publish(topic, data, { qos })`; [`Mqtt::settled`] says later how it went.
    fn publish(&mut self, topic: &str, data: &Value, qos: &Value) -> Ticket;
    /// Whether publish `ticket` has settled (once settled, it says so every time it is asked).
    fn settled(&mut self, ticket: Ticket) -> Option<Settled>;
}

/// A dial at most this often per connection (`RECONNECT_THROTTLE_MS`).
pub const RECONNECT_THROTTLE_MS: f64 = 2000.0;

/// When each connection was last dialled (`lastConnectAttempt`): shared by every node, and never
/// cleared, as the TypeScript module's map isn't.
#[derive(Debug, Default)]
pub struct DialThrottle {
    last: HashMap<String, f64>,
}

impl Shared for DialThrottle {}

impl DialThrottle {
    /// `resolveConnectionHandle`'s auto-connect: a connection that isn't connected and can take a
    /// dial is dialled, at most every [`RECONNECT_THROTTLE_MS`]; a connected one forgets its last
    /// attempt. `now` reads `Date.now()` only when it is needed, as the TypeScript does.
    pub fn visit(&mut self, id: &str, conn: &mut dyn Connection, now: impl FnOnce() -> f64) {
        if conn.status() != Status::Connected && conn.can_connect() {
            let now = now();
            if now - self.last.get(id).copied().unwrap_or(0.0) >= RECONNECT_THROTTLE_MS {
                self.last.insert(id.to_owned(), now);
                conn.dial();
            }
        } else {
            self.last.remove(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake {
        status: Status,
        can: bool,
        dials: u32,
    }

    impl Connection for Fake {
        fn protocol(&self) -> &str {
            "mqtt"
        }
        fn status(&self) -> Status {
            self.status
        }
        fn can_connect(&self) -> bool {
            self.can
        }
        fn dial(&mut self) {
            self.dials += 1;
        }
    }

    #[test]
    fn dials_at_most_every_two_seconds_and_forgets_once_connected() {
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Disconnected, can: true, dials: 0 };
        for now in [5_000.0, 6_999.0, 7_000.0] {
            t.visit("b", &mut c, || now);
        }
        assert_eq!(c.dials, 2);
        c.status = Status::Connected;
        t.visit("b", &mut c, || panic!("a connected connection reads no clock"));
        c.status = Status::Error;
        t.visit("b", &mut c, || 7_001.0); // forgotten: dials at once
        assert_eq!(c.dials, 3);
    }

    #[test]
    fn a_first_dial_waits_until_two_seconds_after_the_epoch() {
        // `lastConnectAttempt.get(id) ?? 0`: a clock reading under 2000 ms never dials.
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Disconnected, can: true, dials: 0 };
        t.visit("b", &mut c, || 1_999.0);
        assert_eq!(c.dials, 0);
    }

    struct Host(Fake);

    impl Net for Host {
        fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
            (id == "broker").then_some(&mut self.0 as &mut dyn Connection)
        }
    }

    struct At(f64);

    impl crate::Clock for At {
        fn date_now(&mut self) -> f64 {
            self.0
        }
        fn performance_now(&mut self) -> f64 {
            self.0
        }
    }

    /// `ctx.connection(protocol)` for a node whose `connectionId` input is `id`.
    fn lookup(
        host: &mut Host,
        shared: &mut crate::shared::SharedState,
        id: Value,
        protocol: Option<&str>,
    ) -> Option<Status> {
        let inputs = latch_value::Map::from_iter([("connectionId".to_owned(), id)]);
        let controls = latch_value::Map::new();
        let (mut edges, mut random, mut clock) = (crate::EdgeState::default(), crate::Rng::new(0), At(10_000.0));
        let errors = crate::errors::ErrorEvents::new();
        let env = crate::Env {
            delta_time: 0.0,
            total_time: 0.0,
            frame_count: 0.0,
            random: &mut random,
            clock: &mut clock,
            errors: &errors,
            shared,
            net: host,
        };
        let mut ctx = crate::Ctx::running("n", &inputs, &controls, None, &mut edges, env);
        ctx.connection(protocol).map(|c| c.status())
    }

    #[test]
    fn ctx_connection_finds_the_named_connection_of_the_protocol_and_dials_it() {
        let mut host = Host(Fake { status: Status::Disconnected, can: true, dials: 0 });
        let mut shared = crate::shared::SharedState::new();
        let broker = || Value::Str("broker".into());
        assert_eq!(lookup(&mut host, &mut shared, broker(), Some("mqtt")), Some(Status::Disconnected));
        assert_eq!(lookup(&mut host, &mut shared, broker(), None), Some(Status::Disconnected));
        assert_eq!(host.0.dials, 1, "the second lookup in the same two seconds doesn't dial");
        assert_eq!(lookup(&mut host, &mut shared, broker(), Some("websocket")), None);
        for id in [Value::Str("other".into()), Value::Str(String::new()), Value::Num(1.0), Value::Null] {
            assert_eq!(lookup(&mut host, &mut shared, id, None), None);
        }
        assert_eq!(host.0.dials, 1);
    }

    #[test]
    fn a_connection_dialling_on_its_own_is_left_alone() {
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Reconnecting, can: false, dials: 0 };
        t.visit("b", &mut c, || panic!("no clock read"));
        assert_eq!(c.dials, 0);
    }
}
