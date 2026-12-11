//! A recorded network for the replay: tests/helpers/fakeNet.ts, played back. Before each frame it
//! applies what the recording says happened (a connection's state, messages arriving, publishes
//! settling); during the frame it logs what the node did, as the fake logged it, for the replay
//! to compare with the recorded calls.

use latch_core::net::{Connection, Listener, Message, Mqtt, Net, Settled, Status, Ticket};
use latch_value::Value;
use latch_value::tagged::decode;
use serde_json::Value as J;
use std::collections::HashMap;

struct Conn {
    id: String,
    protocol: String,
    status: Status,
    can_connect: bool,
}

struct Listening {
    /// Its connection's index in `conns`: the adapter its handle closed over.
    conn: usize,
    live: bool,
    kept: Vec<Message>,
}

/// One case's network. As in the fake, a connection dropped and declared again is a new one, and
/// listeners and publishes are numbered from 0 across all connections.
///
/// A lookup selects a connection and hands out the network itself, which answers for the
/// selected one: the borrow means a node holds one connection at a time.
#[derive(Default)]
pub struct RecordedNet {
    /// Every connection the case declared, dropped ones too (their handles still reach them).
    conns: Vec<Conn>,
    /// Each id's connection now.
    current: HashMap<String, usize>,
    listeners: Vec<Listening>,
    publishes: Vec<Option<Settled>>,
    settled: u64,
    selected: usize,
    calls: Vec<Value>,
}

/// A recorded `ConnectionStatus`.
fn status(s: &str) -> Status {
    match s {
        "disconnected" => Status::Disconnected,
        "connecting" => Status::Connecting,
        "connected" => Status::Connected,
        "reconnecting" => Status::Reconnecting,
        "error" => Status::Error,
        _ => panic!("status {s}"),
    }
}

fn text(j: &J) -> String {
    j.as_str().unwrap_or_else(|| panic!("expected a string, got {j}")).to_owned()
}

impl RecordedNet {
    /// Apply a frame's `net.before` (none when it has no `net`).
    pub fn apply(&mut self, frame: &J) {
        let Some(events) = frame["net"]["before"].as_array() else { return };
        for e in events {
            if let Some(id) = e.get("conn") {
                let id = text(id);
                let at = match self.current.get(&id) {
                    Some(&at) => at,
                    None => {
                        self.conns.push(Conn {
                            id: id.clone(),
                            protocol: "mqtt".into(),
                            status: Status::Disconnected,
                            can_connect: true,
                        });
                        self.current.insert(id, self.conns.len() - 1);
                        self.conns.len() - 1
                    }
                };
                let c = &mut self.conns[at];
                if let Some(p) = e.get("protocol") {
                    c.protocol = text(p);
                }
                if let Some(s) = e.get("status") {
                    c.status = status(&text(s));
                }
                if let Some(b) = e.get("canConnect") {
                    c.can_connect = b.as_bool().unwrap();
                }
            } else if let Some(id) = e.get("drop") {
                self.current.remove(&text(id));
            } else if let Some(id) = e.get("arrive") {
                let at = self.current[&text(id)];
                let message = Message { topic: e.get("topic").map(text), data: decode(&e["data"]).unwrap() };
                for l in self.listeners.iter_mut().filter(|l| l.live && l.conn == at) {
                    l.kept.push(message.clone());
                }
            } else if let Some(n) = e.get("settle") {
                let n = n.as_u64().unwrap() as usize;
                let result = match e.get("error") {
                    Some(err) => Err(text(err)),
                    None => Ok(()),
                };
                self.publishes[n] = Some(Settled { seq: self.settled, result });
                self.settled += 1;
            } else {
                panic!("unknown net event {e}");
            }
        }
    }

    /// What the node did this frame, against the frame's `net.calls`: `None` when they agree.
    pub fn mismatch(&mut self, frame: &J) -> Option<String> {
        let got = std::mem::take(&mut self.calls);
        let expected: Vec<Value> = frame["net"]["calls"]
            .as_array()
            .map(|calls| calls.iter().map(|c| decode(c).unwrap()).collect())
            .unwrap_or_default();
        let same = expected.len() == got.len()
            && expected.iter().zip(&got).all(|(e, g)| matches!(super::compare(e, g, 0), super::Cmp::Exact));
        (!same).then(|| format!("network calls: expected {expected:?}, got {got:?}"))
    }

    fn log(&mut self, call: &str, rest: impl IntoIterator<Item = Value>) {
        let id = self.conns[self.selected].id.clone();
        let items = [Value::Str(call.into()), Value::Str(id)].into_iter().chain(rest).collect();
        self.calls.push(Value::array(items));
    }
}

impl Net for RecordedNet {
    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
        self.selected = *self.current.get(id)?;
        Some(self)
    }

    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        self.selected = self.listeners.get(listener as usize)?.conn;
        Some(self)
    }

    fn take(&mut self, listener: Listener) -> Vec<Message> {
        self.listeners.get_mut(listener as usize).map(|l| std::mem::take(&mut l.kept)).unwrap_or_default()
    }

    fn unlisten(&mut self, listener: Listener) {
        let Some(l) = self.listeners.get_mut(listener as usize) else { return };
        l.live = false;
        self.selected = l.conn;
        self.log("unlisten", [Value::Num(listener as f64)]);
    }

    fn settled(&mut self, ticket: Ticket) -> Option<Settled> {
        self.publishes.get_mut(ticket as usize).and_then(Option::take)
    }
}

impl Connection for RecordedNet {
    fn protocol(&self) -> &str {
        &self.conns[self.selected].protocol
    }
    fn status(&self) -> Status {
        self.conns[self.selected].status
    }
    fn can_connect(&self) -> bool {
        self.conns[self.selected].can_connect
    }
    fn dial(&mut self) {
        self.log("dial", []);
    }
    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        Some(self)
    }
}

impl Mqtt for RecordedNet {
    fn subscribe(&mut self, topic: &Value, qos: &Value) {
        self.log("subscribe", [topic.clone(), qos.clone()]);
    }
    fn unsubscribe(&mut self, topic: &Value) {
        self.log("unsubscribe", [topic.clone()]);
    }
    fn listen(&mut self) -> Listener {
        let n = self.listeners.len();
        self.listeners.push(Listening { conn: self.selected, live: true, kept: Vec::new() });
        self.log("listen", [Value::Num(n as f64)]);
        n as Listener
    }
    fn publish(&mut self, topic: &Value, data: &Value, qos: &Value) -> Ticket {
        let n = self.publishes.len();
        self.publishes.push(None);
        self.log("publish", [topic.clone(), data.clone(), qos.clone(), Value::Num(n as f64)]);
        n as Ticket
    }
}
