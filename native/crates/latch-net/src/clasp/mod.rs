//! CLASP, as the app speaks it through `@clasp-to/core` 4.3.2: the wire codec ([`codec`]), one
//! client ([`client`]), and the eight signal nodes of `packages/engine-ts/src/executors/clasp/` (Connection,
//! Subscribe, Set, Emit, Get, Stream, Bundle, Gesture) with the connection pool they share
//! (`connections.ts`): named connections any node can use, connecting with a timeout, reconnecting
//! with backoff, and the state kept per node; and Video Send and Receive ([`video`]).
//!
//! The pool is shared state ([`Pool`]), as the module-level maps are in TypeScript. What the
//! browser does between frames (timers firing, messages arriving), a node here does at the start
//! of its frame, before anything else ([`Pool::pump`]). A connect the executor awaits holds the
//! frame, up to the same ten seconds; on a page, whose frame Rust can't hold, every node on that
//! connection waits for it instead ([`Reached::NotYet`]), and what a trigger asked for is kept.
//!
//! Where the browser and the recordings part ways, this follows the browser: a connect that times
//! out reports the client's own error ("Connection timeout after 10000ms"), whose timer is set
//! first; under vitest's fake timers both fire before either promise settles and the executor's
//! "Connection timeout" wins. No recorded story times out.

pub mod client;
pub mod codec;
mod video;

use client::{Client, Handshake, Io, Note};
use codec::Out;
use latch_core::inbox::{Deliver, Inbox};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_number;
use latch_value::{Value, js_gt, object, strict_eq};
use std::sync::Arc;

/// Ten seconds: both the executor's race and the client's own timer.
const CONNECTION_TIMEOUT: f64 = 10000.0;
/// A get waits five seconds for its answer.
const GET_TIMEOUT: f64 = 5000.0;
const MAX_RECONNECT_ATTEMPTS: f64 = 10.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Status {
    Disconnected,
    Connecting,
    Connected,
    Error,
}

impl Status {
    fn name(self) -> &'static str {
        match self {
            Status::Disconnected => "disconnected",
            Status::Connecting => "connecting",
            Status::Connected => "connected",
            Status::Error => "error",
        }
    }
}

#[derive(Clone, Debug)]
struct Config {
    url: Value,
    name: Value,
    token: Value,
    auto_connect: Value,
    auto_reconnect: Value,
    reconnect_delay: Value,
}

/// A connect under way: the client waiting for its `WELCOME`, and the epoch it began in.
struct Pending {
    client: Client,
    epoch: u64,
    /// When the client's own timer fires (timer milliseconds).
    deadline: f64,
    /// A frame awaits it that couldn't be held.
    awaited: bool,
}

/// What came of asking for a connection.
enum Reached {
    /// Connected, with a client: where it is.
    Ready(usize),
    /// Not connected, or there is none.
    Not,
    /// Its connect is awaited, and the frame can't be held for it.
    NotYet,
}

/// `ClaspConnection`.
struct Connection {
    /// Which connection object this is (a timer or a get holds on to one).
    key: u64,
    client: Option<Client>,
    status: Status,
    error: Value,
    config: Config,
    subscribers: Vec<String>,
    /// The reconnect timer's id.
    reconnect_timer: Option<u64>,
    attempts: f64,
    manually_disconnected: bool,
    connecting: Option<Pending>,
    epoch: u64,
}

#[derive(Clone, Debug)]
enum Timer {
    Reconnect {
        conn: u64,
    },
    /// A get's five seconds: the client it asked, which get.
    GetTimeout {
        client: u64,
        get: u64,
    },
    /// A connect's own ten seconds (for one no frame waits on).
    ConnectTimeout {
        conn: u64,
        client: u64,
    },
    /// A Video Send's presence, every five seconds: where, and what.
    Presence {
        node: String,
        address: Value,
        value: Value,
    },
}

/// Who a subscription's callback belongs to.
#[derive(Clone, Debug)]
enum Owner {
    Subscribe(String),
    Gesture(String),
    /// A Video Receive's presence subscription, and its stream's.
    Presence(String),
    Stream(String),
    /// A Video Send's key-frame requests.
    Keyframe(String),
}

/// A get's `.then` handlers: the node, the connection object it asked through, and the client.
struct GetWait {
    node: String,
    conn: u64,
    client: u64,
}

/// `nodeSubscriptions`: what a Subscribe node holds.
struct NodeSub {
    connection_id: Value,
    pattern: Value,
    client: u64,
    sub: u32,
}

struct GestureState {
    current_client: Option<u64>,
    /// `(client, subscription)`: the function `on()` returned.
    unsub: Option<(u64, u32)>,
    current_connection_id: Value,
    current_pattern: Value,
    x: f64,
    y: f64,
    pressure: f64,
    phase: String,
    pointer_type: String,
    gesture_id: f64,
    updated: bool,
}

/// What `claspState` holds under `${nodeId}:...`.
enum Kept {
    Inbox(Box<Inbox<Value>>),
    Value(Value),
}

/// The pool and everything the CLASP nodes keep (the module's maps).
#[derive(Default)]
pub struct Pool {
    /// `claspConnections`, by connection id (any value: a `Map`), in insertion order.
    conns: Vec<(Value, Connection)>,
    /// `claspState`.
    state: Vec<(String, Kept)>,
    subs: Vec<(String, NodeSub)>,
    gestures: Vec<(String, GestureState)>,
    /// `videoReceiveState`, `videoSendState`.
    receives: Vec<(String, video::Receive)>,
    sends: Vec<(String, video::Send)>,
    /// Connects `disconnect()` let go of, still running to their end.
    orphans: Vec<Pending>,
    /// `setTimeout`s: id, when (timer milliseconds), what.
    timers: Vec<(u64, f64, Timer)>,
    next_timer: u64,
    next_key: u64,
    next_client: u64,
    next_get: u64,
    /// Subscription callbacks, by (client, subscription).
    callbacks: Vec<((u64, u32), Owner)>,
    gets: Vec<(u64, GetWait)>,
    /// Gets that rejected as they were asked (`send` threw): their handlers run after the frame.
    deferred: Vec<(u64, Result<Value, String>)>,
}

impl Shared for Pool {
    /// What arrived is handled as it comes, not at the next frame: the relay's clock is read from
    /// when its WELCOME came, and an encoder's chunks don't wait.
    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        if self.conns.is_empty() && self.sends.is_empty() && self.orphans.is_empty() {
            return;
        }
        // Nothing done here reads `performance.now()`.
        let mut read = |net: &mut dyn Net, _: client::Reading| net.date_between_frames();
        self.pump(&mut Io { net, now: &mut read }, now_ms);
    }

    /// `gcClaspState`.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let mut ids: Vec<String> = Vec::new();
        let mut add = |id: &str| {
            if !ids.iter().any(|x| x == id) {
                ids.push(id.to_owned());
            }
        };
        self.subs.iter().for_each(|(id, _)| add(id));
        self.receives.iter().for_each(|(id, _)| add(id));
        self.sends.iter().for_each(|(id, _)| add(id));
        self.gestures.iter().for_each(|(id, _)| add(id));
        self.state.iter().for_each(|(k, _)| add(k.split(':').next().unwrap_or("")));
        self.conns.iter().for_each(|(_, c)| c.subscribers.iter().for_each(|id| add(id)));
        for id in ids {
            if !valid(&id) {
                self.dispose_node(&id, net);
            }
        }
    }

    /// `disposeAllClaspConnections`.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let subs: Vec<(u64, u32)> = self.subs.iter().map(|(_, s)| (s.client, s.sub)).collect();
        for (client, sub) in subs {
            self.unsubscribe(net, client, sub);
        }
        let receives: Vec<String> = self.receives.iter().map(|(id, _)| id.clone()).collect();
        for id in receives {
            self.dispose_receive(&id, net);
        }
        let sends: Vec<String> = self.sends.iter().map(|(id, _)| id.clone()).collect();
        for id in sends {
            self.dispose_send(&id, net);
        }
        let gestures: Vec<String> = self.gestures.iter().map(|(id, _)| id.clone()).collect();
        for id in gestures {
            self.dispose_gesture(&id, net);
        }
        for i in 0..self.conns.len() {
            self.disconnect_at(i, net);
        }
        self.conns.clear();
        self.subs.clear();
        self.state.clear();
        self.callbacks.clear();
        self.gets.clear();
    }
}

/// `input ?? control ?? fallback`.
fn either(ctx: &Ctx, id: &str, fallback: Value) -> Value {
    let i = ctx.input(id);
    if !i.is_nullish() {
        return i.clone();
    }
    let c = ctx.control(id);
    if !c.is_nullish() { c.clone() } else { fallback }
}

/// `control ?? fallback`.
fn control(ctx: &Ctx, id: &str, fallback: Value) -> Value {
    let c = ctx.control(id);
    if !c.is_nullish() { c.clone() } else { fallback }
}

/// `isTokenRefused(message)`: the relay refused the connection's token (ERROR 300 or 302), which
/// `connect()` rejects with as `CLASP error <code>: <message>`.
pub(crate) fn token_refused(message: &str) -> bool {
    message.starts_with("CLASP error 300:") || message.starts_with("CLASP error 302:")
}

/// `setTimeout`'s delay: a number, `NaN` and below zero as zero, whole milliseconds.
fn delay_ms(v: f64) -> f64 {
    if v.is_nan() || v < 0.0 { 0.0 } else { v.trunc() }
}

fn s(x: &str) -> Value {
    Value::Str(x.into())
}

impl Pool {
    fn conn_index(&self, id: &Value) -> Option<usize> {
        self.conns.iter().position(|(k, _)| latch_value::same_value_zero(k, id))
    }

    fn conn_by_key(&self, key: u64) -> Option<usize> {
        self.conns.iter().position(|(_, c)| c.key == key)
    }

    fn timer(&mut self, due: f64, t: Timer) -> u64 {
        self.next_timer += 1;
        self.timers.push((self.next_timer, due, t));
        self.next_timer
    }

    fn clear_timer(&mut self, id: u64) {
        self.timers.retain(|(t, _, _)| *t != id);
    }

    fn kept(&self, key: &str) -> Option<&Kept> {
        self.state.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    fn keep(&mut self, key: String, v: Kept) {
        match self.state.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = v,
            None => self.state.push((key, v)),
        }
    }

    fn kept_value(&self, key: &str) -> Value {
        match self.kept(key) {
            Some(Kept::Value(v)) => v.clone(),
            _ => Value::Undefined,
        }
    }

    /// `subscribeInbox(nodeId)`.
    fn inbox(&mut self, node: &str) -> &mut Inbox<Value> {
        let key = format!("{node}:_inbox");
        if !matches!(self.kept(&key), Some(Kept::Inbox(_))) {
            self.keep(key.clone(), Kept::Inbox(Box::default()));
        }
        match self.state.iter_mut().find(|(k, _)| *k == key) {
            Some((_, Kept::Inbox(b))) => b,
            _ => unreachable!("made above"),
        }
    }

    /// `createConnection`.
    fn create(&mut self, id: Value, config: Config) -> usize {
        self.next_key += 1;
        let c = Connection {
            key: self.next_key,
            client: None,
            status: Status::Disconnected,
            error: Value::Null,
            config,
            subscribers: Vec::new(),
            reconnect_timer: None,
            attempts: 0.0,
            manually_disconnected: false,
            connecting: None,
            epoch: 0,
        };
        self.conns.push((id, c));
        self.conns.len() - 1
    }

    /// `getConnection`: the pool's, else one made from the connections panel's CLASP config.
    fn get_connection(&mut self, id: &Value, net: &mut dyn Net) -> Option<usize> {
        if let Some(i) = self.conn_index(id) {
            return Some(i);
        }
        let Value::Str(name) = id else { return None };
        let conn = net.connection(name)?;
        if conn.protocol() != "clasp" {
            return None;
        }
        let managed = conn.config();
        let get = |k: &str| object::get(&managed, k).into_owned();
        let or = |v: Value, d: Value| if v.truthy() { v } else { d };
        let nullish = |v: Value, d: Value| if v.is_nullish() { d } else { v };
        let config = Config {
            url: or(get("url"), s("ws://localhost:7330")),
            name: or(get("name"), s("latch")),
            token: or(get("token"), s("")),
            auto_connect: nullish(get("autoConnect"), Value::Bool(true)),
            auto_reconnect: nullish(get("autoReconnect"), Value::Bool(true)),
            reconnect_delay: nullish(get("reconnectDelay"), Value::Num(5000.0)),
        };
        Some(self.create(id.clone(), config))
    }

    /// `releaseNodeFromOtherConnections`.
    fn release_elsewhere(&mut self, node: &str, keep: &Value, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.conns.len() {
            let (id, c) = &mut self.conns[i];
            let held = c.subscribers.iter().position(|n| n == node);
            if latch_value::same_value_zero(id, keep) || held.is_none() {
                i += 1;
                continue;
            }
            c.subscribers.remove(held.unwrap());
            if c.subscribers.is_empty() {
                self.disconnect_at(i, net);
                self.conns.remove(i);
            } else {
                i += 1;
            }
        }
    }

    fn subscribe_node(&mut self, i: usize, node: &str) {
        let c = &mut self.conns[i].1;
        if !c.subscribers.iter().any(|n| n == node) {
            c.subscribers.push(node.to_owned());
        }
    }

    /// `disconnect(connection)`.
    fn disconnect_at(&mut self, i: usize, net: &mut dyn Net) {
        if let Some(t) = self.conns[i].1.reconnect_timer.take() {
            self.clear_timer(t);
        }
        let c = &mut self.conns[i].1;
        c.manually_disconnected = true;
        c.epoch += 1;
        if let Some(p) = c.connecting.take() {
            self.orphans.push(p);
        }
        let c = &mut self.conns[i].1;
        if let Some(mut client) = c.client.take() {
            client.close(net);
        }
        c.status = Status::Disconnected;
    }

    /// `scheduleReconnect`.
    fn schedule_reconnect(&mut self, i: usize, now: f64) {
        let c = &self.conns[i].1;
        if !c.config.auto_reconnect.truthy() || c.manually_disconnected || c.subscribers.is_empty() {
            return;
        }
        if c.reconnect_timer.is_some() {
            return;
        }
        let base = to_number(&c.config.reconnect_delay);
        let backoff = (base * latch_value::math::pow(2.0, c.attempts.min(MAX_RECONNECT_ATTEMPTS))).min(30000.0);
        let backoff = if backoff.is_nan() || base.is_nan() { f64::NAN } else { backoff };
        let key = c.key;
        let t = self.timer(now + delay_ms(backoff), Timer::Reconnect { conn: key });
        let c = &mut self.conns[i].1;
        c.attempts += 1.0;
        c.reconnect_timer = Some(t);
    }

    /// `doConnect` up to the wait: a client dialling, or (the socket couldn't even be made) the
    /// failure handled.
    fn start_connect(&mut self, i: usize, net: &mut dyn Net, now: f64) -> Result<(), String> {
        let epoch = self.conns[i].1.epoch;
        let c = &mut self.conns[i].1;
        c.status = Status::Connecting;
        c.error = Value::Null;
        self.next_client += 1;
        let cfg = &c.config;
        let token = if cfg.token.truthy() { cfg.token.clone() } else { Value::Undefined };
        match Client::open(self.next_client, net, &cfg.url, cfg.name.clone(), token) {
            Ok(client) => {
                let (key, id) = (c.key, client.id);
                c.connecting = Some(Pending { client, epoch, deadline: now + CONNECTION_TIMEOUT, awaited: false });
                self.timer(now + CONNECTION_TIMEOUT, Timer::ConnectTimeout { conn: key, client: id });
                Ok(())
            }
            Err(e) => {
                self.connect_failed(i, epoch, e.clone(), now);
                Err(e)
            }
        }
    }

    /// The catch in `doConnect`: a token the relay refused isn't tried again (it would be refused
    /// every time); anything else is, with the backoff.
    fn connect_failed(&mut self, i: usize, epoch: u64, message: String, now: f64) {
        let c = &mut self.conns[i].1;
        if c.epoch != epoch {
            return;
        }
        let refused = token_refused(&message);
        c.status = Status::Error;
        c.error = Value::Str(message);
        c.client = None;
        if !refused {
            self.schedule_reconnect(i, now);
        }
    }

    /// A pending connect ended: settle it as `doConnect` does after its `await`.
    fn settle(&mut self, i: usize, net: &mut dyn Net, now: f64) -> Option<Result<(), String>> {
        let p = self.conns[i].1.connecting.as_ref()?;
        let outcome = p.client.handshake.clone();
        if outcome == Handshake::Waiting {
            return None;
        }
        let Pending { client, epoch, .. } = self.conns[i].1.connecting.take().unwrap();
        let id = client.id;
        self.timers.retain(|(_, _, t)| !matches!(t, Timer::ConnectTimeout { client: c, .. } if *c == id));
        match outcome {
            Handshake::Welcomed => {
                let c = &mut self.conns[i].1;
                if c.epoch != epoch {
                    let mut client = client;
                    client.close(net);
                    return Some(Ok(()));
                }
                c.client = Some(client);
                c.status = Status::Connected;
                c.attempts = 0.0;
                Some(Ok(()))
            }
            Handshake::Failed(e) => {
                self.connect_failed(i, epoch, e.clone(), now);
                Some(Err(e))
            }
            Handshake::Waiting => unreachable!(),
        }
    }

    /// `await connect(connection)`: holds the frame while the handshake runs. Where it can't be
    /// held, the connect is marked awaited, and what comes of it is [`Pool::pump`]'s to settle.
    fn connect(&mut self, i: usize, io: &mut Io, now: f64) -> Result<(), String> {
        let c = &self.conns[i].1;
        if c.client.as_ref().is_some_and(|c| c.connected) {
            return Ok(());
        }
        if c.connecting.is_none() {
            self.start_connect(i, io.net, now)?;
        }
        if !io.net.can_hold_frame() {
            if let Some(p) = self.conns[i].1.connecting.as_mut() {
                p.awaited = true;
            }
            return Ok(());
        }
        let deadline = self.conns[i].1.connecting.as_ref().map_or(now, |p| p.deadline);
        let began = std::time::Instant::now();
        loop {
            if let Some(result) = self.settle(i, io.net, now) {
                return result;
            }
            let waited = began.elapsed().as_secs_f64() * 1000.0;
            let left = deadline - now - waited;
            let Some(p) = self.conns[i].1.connecting.as_mut() else { return Ok(()) };
            let events = if left > 0.0 { io.net.socket_wait(p.client.socket, left) } else { Vec::new() };
            if events.is_empty() {
                // Nothing came in time: the client's own timer.
                let elapsed = began.elapsed().as_secs_f64() * 1000.0;
                if deadline - now - elapsed > 0.0 {
                    continue;
                }
                let p = self.conns[i].1.connecting.as_mut().unwrap();
                p.client.close(io.net);
                p.client.handshake = Handshake::Failed(format!("Connection timeout after {CONNECTION_TIMEOUT}ms"));
                continue;
            }
            let notes = p.client.feed(io, events);
            let client = p.client.id;
            self.run_notes(client, notes, io, now);
        }
    }

    /// Whether the connect of `i` is one a frame awaits: the node asking waits for it too.
    fn awaited(&self, i: usize, io: &mut Io) -> bool {
        self.conns[i].1.connecting.as_ref().is_some_and(|p| p.awaited) && !io.net.can_hold_frame()
    }

    /// `getOrConnectConnection`, and whether what it gave is usable: connected, with a client.
    fn reach(&mut self, id: &Value, node: &str, io: &mut Io, now: f64) -> Reached {
        let Some(i) = self.get_or_connect(id, node, io, now) else { return Reached::Not };
        if self.awaited(i, io) {
            return Reached::NotYet;
        }
        let c = &self.conns[i].1;
        if c.status == Status::Connected && c.client.is_some() { Reached::Ready(i) } else { Reached::Not }
    }

    fn get_or_connect(&mut self, id: &Value, node: &str, io: &mut Io, now: f64) -> Option<usize> {
        let i = self.get_connection(id, io.net)?;
        let key = self.conns[i].1.key;
        self.release_elsewhere(node, id, io.net);
        let i = self.conn_by_key(key)?;
        self.subscribe_node(i, node);
        let c = &self.conns[i].1;
        if c.status == Status::Disconnected
            && c.config.auto_connect.truthy()
            && !c.manually_disconnected
            && c.reconnect_timer.is_none()
        {
            let _ = self.connect(i, io, now);
        }
        self.conn_by_key(key)
    }

    /// Run the callbacks a client's notes stand for.
    fn run_notes(&mut self, client: u64, notes: Vec<Note>, io: &mut Io, now: f64) {
        for n in notes {
            match n {
                Note::Matched { sub, value, address } => {
                    match self.callbacks.iter().find(|(k, _)| *k == (client, sub)).map(|(_, o)| o.clone()) {
                        Some(Owner::Subscribe(node)) => {
                            let item = obj(vec![("address", Value::Str(address)), ("value", value)]);
                            self.inbox(&node).receive(item);
                        }
                        Some(Owner::Gesture(node)) => gesture_heard(&mut self.gestures, &node, &value),
                        Some(Owner::Presence(node)) => self.presence_heard(&node, &address, value, io),
                        Some(Owner::Stream(node)) => self.stream_heard(&node, value, io),
                        Some(Owner::Keyframe(node)) => self.key_asked(&node),
                        None => {}
                    }
                }
                Note::Got { get, result } => self.get_settled(get, result),
                Note::Closed => {
                    // `onDisconnect`, registered once the connect succeeded.
                    if let Some(i) =
                        self.conns.iter().position(|(_, c)| c.client.as_ref().is_some_and(|c| c.id == client))
                    {
                        let c = &mut self.conns[i].1;
                        c.status = Status::Disconnected;
                        c.client = None;
                        self.schedule_reconnect(i, now);
                    }
                }
            }
        }
    }

    /// A get's `.then` handlers: kept only while its node still holds that client.
    fn get_settled(&mut self, get: u64, result: Result<Value, String>) {
        let Some(at) = self.gets.iter().position(|(g, _)| *g == get) else { return };
        let (_, w) = self.gets.remove(at);
        let live = self.conn_by_key(w.conn).is_some_and(|i| {
            let c = &self.conns[i].1;
            c.client.as_ref().is_some_and(|c| c.id == w.client) && c.subscribers.contains(&w.node)
        });
        if !live {
            return;
        }
        match result {
            Ok(v) => {
                self.keep(format!("{}:_getValue", w.node), Kept::Value(v));
                self.keep(format!("{}:_getError", w.node), Kept::Value(Value::Null));
            }
            Err(e) => self.keep(format!("{}:_getError", w.node), Kept::Value(Value::Str(e))),
        }
    }

    /// What happened since the last frame, in the browser's order: timers that came due, then
    /// what arrived on each socket.
    fn pump(&mut self, io: &mut Io, now: f64) {
        for (get, result) in std::mem::take(&mut self.deferred) {
            self.get_settled(get, result);
        }
        loop {
            let next = self
                .timers
                .iter()
                .filter(|(_, due, _)| *due <= now)
                .min_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)))
                .map(|(id, _, _)| *id);
            let Some(id) = next else { break };
            let at = self.timers.iter().position(|(t, _, _)| *t == id).unwrap();
            let (_, due, timer) = self.timers.remove(at);
            // An interval's next run is set before this one's callback, as the clock sets it.
            if let Timer::Presence { .. } = &timer {
                self.timers.push((id, due + video::PRESENCE_EVERY, timer.clone()));
            }
            self.fire(timer, io, due);
        }
        // What the codecs made, before the sockets' messages (the browser's order of tasks).
        self.land_decoded(io);
        self.land_encoded(io);
        for o in 0..self.orphans.len() {
            let events = io.net.socket_events(self.orphans[o].client.socket);
            let _ = self.orphans[o].client.feed(io, events);
        }
        let net = &mut *io.net;
        self.orphans.retain_mut(|p| match p.client.handshake {
            Handshake::Waiting => true,
            Handshake::Welcomed => {
                p.client.close(net);
                false
            }
            Handshake::Failed(_) => false,
        });
        for i in 0..self.conns.len() {
            if let Some(p) = self.conns[i].1.connecting.as_mut() {
                let events = io.net.socket_events(p.client.socket);
                let notes = p.client.feed(io, events);
                let client = p.client.id;
                self.run_notes(client, notes, io, now);
                let _ = self.settle(i, io.net, now);
            }
            let Some(c) = self.conns.get_mut(i).and_then(|(_, c)| c.client.as_mut()) else { continue };
            let events = io.net.socket_events(c.socket);
            if events.is_empty() {
                continue;
            }
            let notes = c.feed(io, events);
            let client = c.id;
            self.run_notes(client, notes, io, now);
        }
        self.pump_sends(io, now);
    }

    fn fire(&mut self, timer: Timer, io: &mut Io, now: f64) {
        match timer {
            Timer::Reconnect { conn } => {
                let Some(i) = self.conn_by_key(conn) else { return };
                self.conns[i].1.reconnect_timer = None;
                let c = &self.conns[i].1;
                if c.client.as_ref().is_some_and(|c| c.connected) || c.connecting.is_some() {
                    return;
                }
                let _ = self.start_connect(i, io.net, now);
            }
            Timer::GetTimeout { client, get } => {
                if let Some(c) = self.client_mut(client) {
                    c.forget_get(get);
                }
                self.get_settled(get, Err("Timeout".into()));
            }
            Timer::ConnectTimeout { conn, client } => {
                let net = &mut *io.net;
                if let Some(o) = self.orphans.iter_mut().find(|p| p.client.id == client) {
                    o.client.close(net);
                    o.client.handshake = Handshake::Failed(String::new());
                    return;
                }
                let Some(i) = self.conn_by_key(conn) else { return };
                let Some(p) = self.conns[i].1.connecting.as_mut().filter(|p| p.client.id == client) else { return };
                if p.client.handshake != Handshake::Waiting {
                    return;
                }
                p.client.close(net);
                p.client.handshake = Handshake::Failed(format!("Connection timeout after {CONNECTION_TIMEOUT}ms"));
                let _ = self.settle(i, net, now);
            }
            Timer::Presence { node, address, value } => self.presence_due(&node, &address, &value, io),
        }
    }

    fn client_mut(&mut self, id: u64) -> Option<&mut Client> {
        self.conns.iter_mut().find_map(|(_, c)| c.client.as_mut().filter(|c| c.id == id))
    }

    /// A subscription's unsubscribe function, on whichever client it was made.
    fn unsubscribe(&mut self, net: &mut dyn Net, client: u64, sub: u32) {
        self.callbacks.retain(|(k, _)| *k != (client, sub));
        if let Some(c) = self.client_mut(client) {
            let mut no_clock = |_: &mut dyn Net, _: client::Reading| 0.0;
            let _ = c.unsubscribe(&mut Io { net, now: &mut no_clock }, sub);
        }
    }

    fn dispose_gesture(&mut self, node: &str, net: &mut dyn Net) {
        let Some(at) = self.gestures.iter().position(|(n, _)| n == node) else { return };
        let (_, g) = self.gestures.remove(at);
        if let Some((client, sub)) = g.unsub {
            self.unsubscribe(net, client, sub);
        }
    }

    /// `disposeClaspNode`.
    fn dispose_node(&mut self, node: &str, net: &mut dyn Net) {
        if let Some(at) = self.subs.iter().position(|(n, _)| n == node) {
            let (_, sub) = self.subs.remove(at);
            self.unsubscribe(net, sub.client, sub.sub);
        }
        let mut i = 0;
        while i < self.conns.len() {
            let c = &mut self.conns[i].1;
            let Some(at) = c.subscribers.iter().position(|n| n == node) else {
                i += 1;
                continue;
            };
            c.subscribers.remove(at);
            if c.subscribers.is_empty() {
                self.disconnect_at(i, net);
                self.conns.remove(i);
            } else {
                i += 1;
            }
        }
        let prefix = format!("{node}:");
        self.state.retain(|(k, _)| !k.starts_with(&prefix));
        self.dispose_receive(node, net);
        self.dispose_send(node, net);
        self.dispose_gesture(node, net);
    }
}

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut m = latch_value::Map::new();
    for (k, v) in pairs {
        object::set(&mut m, k.to_owned(), v);
    }
    Value::Object(Arc::new(m))
}

/// The Gesture node's callback.
fn gesture_heard(gestures: &mut [(String, GestureState)], node: &str, value: &Value) {
    let Some((_, g)) = gestures.iter_mut().find(|(n, _)| n == node) else { return };
    if !value.truthy() || !matches!(value, Value::Object(_) | Value::Array(_) | Value::Opaque(_) | Value::Bytes(_)) {
        return;
    }
    let get = |k: &str| object::get(value, k).into_owned();
    if let Value::Num(x) = get("x") {
        g.x = x;
    }
    if let Value::Num(y) = get("y") {
        g.y = y;
    }
    if let Value::Num(p) = get("pressure") {
        g.pressure = p;
    }
    if let Value::Str(p) = get("phase") {
        g.phase = p;
    }
    if let Value::Str(p) = get("pointerType") {
        g.pointer_type = p;
    }
    if let Value::Num(n) = get("gestureId") {
        g.gesture_id = n;
    }
    g.updated = true;
}

/// Run `f` on the pool once it has caught up with what happened since the last frame.
fn with_pool<R>(ctx: &mut Ctx<'_>, f: impl FnOnce(&mut Pool, &mut Io, f64) -> R) -> R {
    let now = ctx.total_time * 1000.0;
    let mut none = latch_core::net::NoNet;
    let (pool, net, clock) = ctx.shared_net::<Pool>();
    let net = net.unwrap_or(&mut none);
    let clock = clock.expect("CLASP nodes read the clock: a runner gives one");
    let mut read = |net: &mut dyn Net, r: client::Reading| match r {
        client::Reading::Date => net.clock_between_frames().unwrap_or_else(|| clock.date_now()),
        client::Reading::Perf => clock.performance_now(),
    };
    let mut io = Io { net, now: &mut read };
    pool.pump(&mut io, now);
    f(pool, &mut io, now)
}

fn outputs(pairs: Vec<(&str, Value)>) -> Outputs {
    let mut out = Outputs::new();
    for (k, v) in pairs {
        out.insert(k.into(), v);
    }
    out
}

fn sent(ok: bool, error: Value) -> Outputs {
    outputs(vec![("sent", Value::Bool(ok)), ("error", error)])
}

fn err_or_null(r: &Result<(), String>) -> Value {
    match r {
        Ok(()) => Value::Null,
        Err(e) => Value::Str(e.clone()),
    }
}

/// The client of usable connection `i`.
fn client(pool: &mut Pool, i: usize) -> &mut Client {
    pool.conns[i].1.client.as_mut().expect("usable() checked it")
}

#[derive(Default)]
pub struct ClaspConnectionNode {
    /// `disconnect` rose in a frame that awaits a connect: it comes after.
    disconnect_due: bool,
}

impl Node for ClaspConnectionNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = control(ctx, "connectionId", s("default"));
        let config = Config {
            url: either(ctx, "url", s("ws://localhost:7330")),
            name: control(ctx, "name", s("latch")),
            token: control(ctx, "token", s("")),
            auto_connect: control(ctx, "autoConnect", Value::Bool(true)),
            auto_reconnect: control(ctx, "autoReconnect", Value::Bool(true)),
            reconnect_delay: control(ctx, "reconnectDelay", Value::Num(5000.0)),
        };
        let connect = ctx.input("connect").clone();
        let disconnect = ctx.input("disconnect").clone();
        let connect_trigger = ctx.rising_edge("connect", &connect);
        self.disconnect_due |= ctx.rising_edge("disconnect", &disconnect);
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let auto_connect = config.auto_connect.truthy();
            let i = match pool.get_connection(&connection_id, io.net) {
                Some(i) => {
                    pool.conns[i].1.config = config;
                    i
                }
                None => pool.create(connection_id.clone(), config),
            };
            let key = pool.conns[i].1.key;
            pool.release_elsewhere(&node, &connection_id, io.net);
            let mut i = pool.conn_by_key(key).expect("kept");
            pool.subscribe_node(i, &node);
            if connect_trigger {
                pool.conns[i].1.manually_disconnected = false;
            }
            let c = &pool.conns[i].1;
            if (connect_trigger
                || (auto_connect
                    && c.status == Status::Disconnected
                    && c.reconnect_timer.is_none()
                    && !c.manually_disconnected))
                && let Err(e) = pool.connect(i, io, now)
            {
                i = pool.conn_by_key(key).expect("kept");
                pool.conns[i].1.error = Value::Str(e);
            }
            let i = pool.conn_by_key(key).expect("kept");
            if !pool.awaited(i, io) && std::mem::take(&mut self.disconnect_due) {
                pool.disconnect_at(i, io.net);
            }
            let c = &pool.conns[i].1;
            outputs(vec![
                ("connected", Value::Bool(c.status == Status::Connected)),
                ("status", s(c.status.name())),
                ("error", c.error.clone()),
                ("session", c.client.as_ref().map_or(Value::Null, |c| c.session.clone())),
                ("connectionId", connection_id),
            ])
        }))
    }
}

fn not_subscribed() -> Outputs {
    outputs(vec![
        ("value", Value::Null),
        ("address", Value::Null),
        ("type", Value::Null),
        ("revision", Value::Null),
        ("subscribed", Value::Bool(false)),
    ])
}

#[derive(Default)]
pub struct ClaspSubscribeNode;

impl Node for ClaspSubscribeNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let pattern = either(ctx, "pattern", s("/**"));
        let mode = Deliver::from_control(ctx.control("deliver"));
        if !connection_id.truthy() {
            return Ok(not_subscribed());
        }
        let node = ctx.node_id.to_owned();
        with_pool(ctx, |pool, io, now| {
            let Reached::Ready(i) = pool.reach(&connection_id, &node, io, now) else { return Ok(not_subscribed()) };
            let client_id = client(pool, i).id;
            let existing = pool.subs.iter().position(|(n, _)| *n == node);
            let stale = existing.is_none_or(|at| {
                let e = &pool.subs[at].1;
                !strict_eq(&e.connection_id, &connection_id)
                    || !strict_eq(&e.pattern, &pattern)
                    || e.client != client_id
            });
            if stale {
                if let Some(at) = existing {
                    let (c, sub) = (pool.subs[at].1.client, pool.subs[at].1.sub);
                    pool.unsubscribe(io.net, c, sub);
                }
                let (sub, sent) = client(pool, i).subscribe(io, pattern.clone());
                pool.callbacks.push(((client_id, sub), Owner::Subscribe(node.clone())));
                sent.map_err(NodeError::new)?;
                let record = NodeSub { connection_id: connection_id.clone(), pattern, client: client_id, sub };
                match existing {
                    Some(at) => pool.subs[at].1 = record,
                    None => pool.subs.push((node.clone(), record)),
                }
            }
            let got = pool.inbox(&node).deliver(mode);
            if got.received
                && let Some(item) = &got.item
            {
                pool.keep(format!("{node}:_lastAddress"), Kept::Value(object::get(item, "address").into_owned()));
                pool.keep(format!("{node}:_lastValue"), Kept::Value(object::get(item, "value").into_owned()));
                pool.keep(format!("{node}:_lastType"), Kept::Value(s("param")));
            }
            let or_null = |v: Value| if matches!(v, Value::Undefined) { Value::Null } else { v };
            Ok(outputs(vec![
                ("messages", Value::array(got.batch)),
                ("dropped", Value::Num(got.dropped as f64)),
                ("value", or_null(pool.kept_value(&format!("{node}:_lastValue")))),
                ("address", or_null(pool.kept_value(&format!("{node}:_lastAddress")))),
                ("type", or_null(pool.kept_value(&format!("{node}:_lastType")))),
                ("revision", Value::Null),
                ("subscribed", Value::Bool(true)),
                ("updated", Value::Bool(got.received)),
            ]))
        })
    }
}

/// What this frame's trigger asks for, else what one asked for in a frame that awaited the
/// connection (`kept`).
fn or_kept<T>(asked: Option<T>, kept: &mut Option<T>) -> Option<T> {
    let before = kept.take();
    asked.or(before)
}

#[derive(Default)]
pub struct ClaspSetNode {
    kept: Option<(Value, Value)>,
}

impl Node for ClaspSetNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let address = either(ctx, "address", s("/param"));
        let value = ctx.input("value").clone();
        let trigger = ctx.input("trigger").truthy();
        if !connection_id.truthy() {
            return Ok(sent(false, s("No connection selected")));
        }
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let asked = (trigger && !matches!(value, Value::Undefined)).then_some((address, value));
            let asked = or_kept(asked, &mut self.kept);
            let i = match pool.reach(&connection_id, &node, io, now) {
                Reached::Ready(i) => i,
                Reached::Not => return sent(false, s("Not connected")),
                Reached::NotYet => {
                    self.kept = asked;
                    return sent(false, Value::Null);
                }
            };
            let Some((address, value)) = asked else { return sent(false, Value::Null) };
            let r = client(pool, i).set(io, address, value);
            sent(r.is_ok(), err_or_null(&r))
        }))
    }
}

#[derive(Default)]
pub struct ClaspEmitNode {
    kept: Option<(Value, Value)>,
}

impl Node for ClaspEmitNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let address = either(ctx, "address", s("/event"));
        let payload = ctx.input("payload").clone();
        let trigger = ctx.input("trigger").clone();
        let fire = ctx.rising_edge("trigger", &trigger);
        if !connection_id.truthy() {
            return Ok(sent(false, s("No connection selected")));
        }
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let asked = or_kept(fire.then_some((address, payload)), &mut self.kept);
            let i = match pool.reach(&connection_id, &node, io, now) {
                Reached::Ready(i) => i,
                Reached::Not => return sent(false, s("Not connected")),
                Reached::NotYet => {
                    self.kept = asked;
                    return sent(false, Value::Null);
                }
            };
            let Some((address, payload)) = asked else { return sent(false, Value::Null) };
            let r = client(pool, i).emit(io, address, payload);
            sent(r.is_ok(), err_or_null(&r))
        }))
    }
}

fn value_error(value: Value, error: Value) -> Outputs {
    outputs(vec![("value", value), ("error", error)])
}

#[derive(Default)]
pub struct ClaspGetNode {
    kept: Option<()>,
}

impl Node for ClaspGetNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let address = either(ctx, "address", s("/param"));
        let trigger = ctx.input("trigger").clone();
        let fire = ctx.rising_edge("trigger", &trigger);
        if !connection_id.truthy() {
            return Ok(value_error(Value::Null, s("No connection selected")));
        }
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let asked = or_kept(fire.then_some(()), &mut self.kept);
            let i = match pool.reach(&connection_id, &node, io, now) {
                Reached::Ready(i) => i,
                Reached::Not => return value_error(Value::Null, s("Not connected")),
                Reached::NotYet => {
                    self.kept = asked;
                    return value_error(Value::Null, Value::Null);
                }
            };
            if let Some(v) = client(pool, i).cached(&address) {
                return value_error(v, Value::Null);
            }
            if asked.is_some() {
                pool.next_get += 1;
                let get = pool.next_get;
                let (conn_key, client_id) = (pool.conns[i].1.key, client(pool, i).id);
                pool.gets.push((get, GetWait { node: node.clone(), conn: conn_key, client: client_id }));
                match client(pool, i).get(io, address, get) {
                    // Sent: its five seconds start.
                    Ok(None) => {
                        pool.timer(now + GET_TIMEOUT, Timer::GetTimeout { client: client_id, get });
                    }
                    Ok(Some(v)) => pool.deferred.push((get, Ok(v))),
                    // The promise rejected, but its timer was set first and still runs out.
                    Err(e) => {
                        pool.timer(now + GET_TIMEOUT, Timer::GetTimeout { client: client_id, get });
                        pool.deferred.push((get, Err(e)));
                    }
                }
            }
            let or_null = |v: Value| if v.is_nullish() { Value::Null } else { v };
            value_error(
                or_null(pool.kept_value(&format!("{node}:_getValue"))),
                or_null(pool.kept_value(&format!("{node}:_getError"))),
            )
        }))
    }
}

#[derive(Default)]
pub struct ClaspStreamNode;

impl Node for ClaspStreamNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let address = either(ctx, "address", s("/stream"));
        let value = ctx.input("value").clone();
        let enabled = control(ctx, "enabled", Value::Bool(true));
        let off = || outputs(vec![("sent", Value::Bool(false))]);
        if !connection_id.truthy() || !enabled.truthy() {
            return Ok(off());
        }
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let Reached::Ready(i) = pool.reach(&connection_id, &node, io, now) else { return off() };
            if matches!(value, Value::Undefined) {
                return off();
            }
            let ok = client(pool, i).stream(io, address, value).is_ok();
            outputs(vec![("sent", Value::Bool(ok))])
        }))
    }
}

/// `client.bundle(messages)`'s `messages.map(...)`: each `{ set: [address, value] }` or
/// `{ emit: [address, payload] }`, or what it throws.
fn bundle_messages(messages: &Value) -> Result<Vec<Out>, String> {
    let Value::Array(items) = messages else { return Err("messages.map is not a function".into()) };
    items
        .iter()
        .map(|m| {
            if m.is_nullish() {
                let what = if matches!(m, Value::Null) { "null" } else { "undefined" };
                return Err(format!("Cannot read properties of {what} (reading 'set')"));
            }
            let at = |v: &Value, k: &str| object::get(v, k).into_owned();
            let set = at(m, "set");
            if set.truthy() {
                return Ok(Out::Set { address: at(&set, "0"), value: at(&set, "1") });
            }
            let emit = at(m, "emit");
            if emit.truthy() {
                return Ok(Out::Event { address: at(&emit, "0"), payload: Some(at(&emit, "1")), timestamp: None });
            }
            Err("Invalid bundle message".into())
        })
        .collect()
}

#[derive(Default)]
pub struct ClaspBundleNode {
    kept: Option<(Value, Value)>,
}

impl Node for ClaspBundleNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let messages = ctx.input("messages").clone();
        let trigger = ctx.input("trigger").clone();
        let fire = ctx.rising_edge("trigger", &trigger);
        let at = ctx.input("at").clone();
        if !connection_id.truthy() {
            return Ok(sent(false, s("No connection selected")));
        }
        let node = ctx.node_id.to_owned();
        Ok(with_pool(ctx, |pool, io, now| {
            let some = messages.truthy() && js_gt(&object::get(&messages, "length"), &Value::Num(0.0));
            let asked = or_kept((fire && some).then_some((messages, at)), &mut self.kept);
            let i = match pool.reach(&connection_id, &node, io, now) {
                Reached::Ready(i) => i,
                Reached::Not => return sent(false, s("Not connected")),
                Reached::NotYet => {
                    self.kept = asked;
                    return sent(false, Value::Null);
                }
            };
            let Some((messages, at)) = asked else { return sent(false, Value::Null) };
            let at = if at.truthy() { at } else { Value::Undefined };
            let r = bundle_messages(&messages).and_then(|outs| client(pool, i).bundle(io, outs, at));
            sent(r.is_ok(), err_or_null(&r))
        }))
    }
}

fn gesture_outputs(x: f64, y: f64, pressure: f64, phase: &str, pointer: &str, updated: bool) -> Outputs {
    outputs(vec![
        ("x", Value::Num(x)),
        ("y", Value::Num(y)),
        ("pressure", Value::Num(pressure)),
        ("phase", s(phase)),
        ("pointerType", s(pointer)),
        ("updated", Value::Bool(updated)),
    ])
}

#[derive(Default)]
pub struct ClaspGestureNode;

impl Node for ClaspGestureNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = either(ctx, "connectionId", s(""));
        let pattern = control(ctx, "pattern", s("/gesture/**"));
        if !connection_id.truthy() {
            return Ok(gesture_outputs(0.0, 0.0, 0.0, "", "", false));
        }
        let node = ctx.node_id.to_owned();
        with_pool(ctx, |pool, io, now| {
            let Reached::Ready(i) = pool.reach(&connection_id, &node, io, now) else {
                return Ok(gesture_outputs(0.0, 0.0, 0.0, "", "", false));
            };
            let client_id = client(pool, i).id;
            if !pool.gestures.iter().any(|(n, _)| *n == node) {
                let fresh = GestureState {
                    current_client: None,
                    unsub: None,
                    current_connection_id: s(""),
                    current_pattern: s(""),
                    x: 0.0,
                    y: 0.0,
                    pressure: 0.0,
                    phase: String::new(),
                    pointer_type: String::new(),
                    gesture_id: 0.0,
                    updated: false,
                };
                pool.gestures.push((node.clone(), fresh));
            }
            let at = pool.gestures.iter().position(|(n, _)| *n == node).expect("made above");
            let g = &pool.gestures[at].1;
            let stale = !strict_eq(&g.current_connection_id, &connection_id)
                || !strict_eq(&g.current_pattern, &pattern)
                || g.current_client != Some(client_id);
            if stale {
                if let Some((c, sub)) = pool.gestures[at].1.unsub.take() {
                    pool.unsubscribe(io.net, c, sub);
                }
                let (sub, sent) = client(pool, i).subscribe(io, pattern.clone());
                pool.callbacks.push(((client_id, sub), Owner::Gesture(node.clone())));
                sent.map_err(NodeError::new)?;
                let g = &mut pool.gestures[at].1;
                g.unsub = Some((client_id, sub));
                g.current_connection_id = connection_id.clone();
                g.current_client = Some(client_id);
                g.current_pattern = pattern;
            }
            let g = &mut pool.gestures[at].1;
            let out = gesture_outputs(g.x, g.y, g.pressure, &g.phase, &g.pointer_type, g.updated);
            g.updated = false;
            Ok(out)
        })
    }
}

/// The signal nodes.
const SIGNALS: &[Ported] = &[
    Ported::new::<ClaspConnectionNode>("clasp-connection"),
    Ported::new::<ClaspSubscribeNode>("clasp-subscribe"),
    Ported::new::<ClaspSetNode>("clasp-set"),
    Ported::new::<ClaspEmitNode>("clasp-emit"),
    Ported::new::<ClaspGetNode>("clasp-get"),
    Ported::new::<ClaspStreamNode>("clasp-stream"),
    Ported::new::<ClaspBundleNode>("clasp-bundle"),
    Ported::new::<ClaspGestureNode>("clasp-gesture"),
];

/// The CLASP nodes, file by file.
pub const NODES: &[&[Ported]] = &[SIGNALS, video::NODES];
