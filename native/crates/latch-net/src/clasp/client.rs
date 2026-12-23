//! One CLASP client as `@clasp-to/core` 4.3.2's `Clasp` class runs (what the nodes use of it), on a
//! socket the node owns: the handshake (`HELLO`, then waiting for `WELCOME`), the parameter cache,
//! subscriptions and the order their callbacks run in, `get`, `time()`, and answering `PING`.
//!
//! Callbacks come back as [`Note`]s for the caller to run, in the order the library would have
//! called them. A callback that throws in the library (a subscription whose pattern isn't a string,
//! or isn't a valid regular expression once its wildcards are rewritten) ends that message's
//! handling there, as the exception does: later subscribers, and the rest of a bundle, never hear
//! of it.

use super::codec::{self, Out};
use latch_core::net::{Net, SocketEvent, Ticket};
use latch_value::regexp::RegExp;
use latch_value::{Value, object, strict_eq};
use std::collections::HashMap;
use std::sync::Arc;

/// Which clock a reading is of.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reading {
    /// `Date.now()`.
    Date,
    /// `performance.now()`.
    Perf,
}

/// What the client needs from its host while it works: the socket, and the clocks.
pub struct Io<'a> {
    pub net: &'a mut dyn Net,
    /// A clock read: `Date.now()` (a reading the browser took between frames first, if the host
    /// has one) or `performance.now()`.
    pub now: &'a mut dyn FnMut(&mut dyn Net, Reading) -> f64,
}

impl Io<'_> {
    pub fn date_now(&mut self) -> f64 {
        (self.now)(self.net, Reading::Date)
    }

    pub fn performance_now(&mut self) -> f64 {
        (self.now)(self.net, Reading::Perf)
    }
}

/// Where `connect()` stands.
#[derive(Clone, Debug, PartialEq)]
pub enum Handshake {
    Waiting,
    Welcomed,
    /// Rejected, with the message.
    Failed(String),
}

/// A callback the library would run, for the caller to run.
#[derive(Clone, Debug)]
pub enum Note {
    /// Subscription `sub`'s callback, with `(value, address)`.
    Matched { sub: u32, value: Value, address: String },
    /// A `SNAPSHOT` answered pending `get` `get` with `value`.
    Got { get: u64, value: Value },
    /// `ws.onclose` after the handshake: the `onDisconnect` callbacks.
    Closed,
}

pub struct Client {
    /// Unique among the clients a pool makes: `connection.client === askedClient`.
    pub id: u64,
    pub socket: Ticket,
    /// `ws.readyState === OPEN`, with `ws` still set (`close()` clears it).
    open: bool,
    /// `client.connected`.
    pub connected: bool,
    /// `client.session`: `null` until a `WELCOME`.
    pub session: Value,
    offset: f64,
    params: HashMap<String, Value>,
    /// `subscriptions`, in the order a `Map` keeps them.
    subs: Vec<(u32, Value)>,
    next_sub: u32,
    /// `pendingGets`: by address (a `Map`, so `5` and `"5"` differ), each with the get it resolves.
    pending: Vec<(Value, u64)>,
    pub handshake: Handshake,
    name: Value,
    token: Value,
}

/// `new WebSocket(url)`'s URL check, as the browser (and the test fake) make it.
fn check_url(url: &str) -> Result<(), String> {
    url::Url::parse(url)
        .map(|_| ())
        .map_err(|_| format!("Failed to construct 'WebSocket': The URL '{url}' is invalid."))
}

/// `matchPattern(pattern, address)`: the wildcards become a regular expression, nothing escaped.
/// `Err` where the library throws.
pub fn matches(pattern: &Value, address: &str) -> Result<bool, String> {
    let Value::Str(p) = pattern else {
        return Err("pattern.replace is not a function".into());
    };
    let source = p.replace("**", "§§").replace('*', "[^/]+").replace("§§", ".*");
    let re = RegExp::new(&format!("^{source}$"), "")?;
    Ok(re.test(address))
}

impl Client {
    /// `new Clasp(url, { name, token, reconnect: false }).connect()`, up to the socket: `Err` where
    /// `new WebSocket` throws (no socket is made then).
    pub fn open(id: u64, net: &mut dyn Net, url: &Value, name: Value, token: Value) -> Result<Client, String> {
        let url = latch_value::number::to_js_string(url);
        check_url(&url)?;
        let socket = net.socket_open(&url, Some("clasp"));
        Ok(Client {
            id,
            socket,
            open: false,
            connected: false,
            session: Value::Null,
            offset: 0.0,
            params: HashMap::new(),
            subs: Vec::new(),
            next_sub: 1,
            pending: Vec::new(),
            handshake: Handshake::Waiting,
            name,
            token,
        })
    }

    /// `send(message, qos)`: nothing unless the socket is open; what the encoder throws.
    fn send(&mut self, io: &mut Io, m: &Out, qos: u8) -> Result<(), String> {
        if self.open {
            let frame = codec::encode(m, qos)?;
            io.net.socket_send(self.socket, &frame);
        }
        Ok(())
    }

    /// The socket's handlers for what happened on it (`events`), in order.
    pub fn feed(&mut self, io: &mut Io, events: Vec<SocketEvent>) -> Vec<Note> {
        let mut notes = Vec::new();
        for e in events {
            match e {
                SocketEvent::Open => {
                    self.open = true;
                    // `sendHello()`: a throw here (a name past the buffer) leaves the handler.
                    let hello = Out::Hello { name: self.name.clone(), token: self.token.clone() };
                    let _ = self.send(io, &hello, 0);
                }
                SocketEvent::Message(bytes) => {
                    let Ok(m) = codec::decode(&bytes) else { continue };
                    let _ = self.handle(io, &m, &mut notes);
                    let welcome = matches!(object::get(&m, "type").as_ref(), Value::Str(t) if t == "WELCOME");
                    if welcome && self.handshake == Handshake::Waiting {
                        self.handshake = Handshake::Welcomed;
                        self.connected = true;
                    }
                }
                SocketEvent::Error => {
                    self.open = false;
                    if self.handshake == Handshake::Waiting {
                        self.handshake = Handshake::Failed("WebSocket error".into());
                    }
                }
                SocketEvent::Close => {
                    self.open = false;
                    self.connected = false;
                    notes.push(Note::Closed);
                    if self.handshake == Handshake::Waiting {
                        self.handshake = Handshake::Failed("Connection closed before WELCOME".into());
                    }
                }
            }
        }
        notes
    }

    /// The subscriptions matching `address`, in order, each told; `Err` where matching throws.
    fn notify(&self, address: &str, value: &Value, notes: &mut Vec<Note>) -> Result<(), String> {
        for (id, pattern) in &self.subs {
            if matches(pattern, address)? {
                notes.push(Note::Matched { sub: *id, value: value.clone(), address: address.to_owned() });
            }
        }
        Ok(())
    }

    /// `handleMessage`.
    fn handle(&mut self, io: &mut Io, m: &Value, notes: &mut Vec<Note>) -> Result<(), String> {
        let get = |k: &str| object::get(m, k).into_owned();
        let Value::Str(kind) = get("type") else { return Ok(()) };
        match kind.as_str() {
            "WELCOME" => {
                self.session = get("session");
                let time = latch_value::number::to_number(&get("time"));
                self.offset = time - io.date_now() * 1e3;
            }
            "SET" => {
                let (address, value) = (text(&get("address")), get("value"));
                self.params.insert(address.clone(), value.clone());
                self.notify(&address, &value, notes)?;
            }
            "SNAPSHOT" => {
                if let Value::Array(params) = get("params") {
                    for p in params.iter() {
                        let address = text(&object::get(p, "address"));
                        let value = object::get(p, "value").into_owned();
                        self.params.insert(address.clone(), value.clone());
                        let key = Value::Str(address.clone());
                        if let Some(i) = self.pending.iter().position(|(a, _)| strict_eq(a, &key)) {
                            let (_, get) = self.pending.remove(i);
                            notes.push(Note::Got { get, value: value.clone() });
                        }
                        self.notify(&address, &value, notes)?;
                    }
                }
            }
            "PUBLISH" => {
                let value = if get("signal") == Value::Str("gesture".into()) {
                    let payload = match (get("payload"), get("value")) {
                        (p, _) if !p.is_nullish() => p,
                        (_, v) if !v.is_nullish() => v,
                        _ => Value::Object(Arc::default()),
                    };
                    let mut map = spread(&payload);
                    let phase = get("phase");
                    if !matches!(phase, Value::Undefined) {
                        object::set(&mut map, "phase".into(), phase);
                    }
                    let id = get("id");
                    if !matches!(id, Value::Undefined) {
                        object::set(&mut map, "gestureId".into(), id);
                    }
                    Value::Object(Arc::new(map))
                } else {
                    match (get("value"), get("payload")) {
                        (v, _) if !v.is_nullish() => v,
                        (_, p) if !p.is_nullish() => p,
                        _ => Value::Null,
                    }
                };
                self.notify(&text(&get("address")), &value, notes)?;
            }
            "PING" => self.send(io, &Out::Pong, 0)?,
            "SYNC" => {
                let (t1, t2, t3) = (get("t1"), get("t2"), get("t3"));
                if !matches!(t2, Value::Undefined) && !matches!(t3, Value::Undefined) {
                    let n = latch_value::number::to_number;
                    let t4 = io.date_now() * 1e3;
                    let round_trip = t4 - n(&t1) - (n(&t3) - n(&t2));
                    self.offset = n(&t2) - n(&t1) - round_trip / 2.0;
                }
            }
            "BUNDLE" => {
                if let Value::Array(inner) = get("messages") {
                    for m in inner.iter() {
                        self.handle(io, m, notes)?;
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// `client.time()`: microseconds on the relay's clock.
    pub fn time(&self, io: &mut Io) -> f64 {
        io.date_now() * 1e3 + self.offset
    }

    /// `client.on(pattern, cb)`: the subscription's id, and whether `send` threw (the callback is
    /// registered before it sends, so it stays either way).
    pub fn subscribe(&mut self, io: &mut Io, pattern: Value) -> (u32, Result<(), String>) {
        let id = self.next_sub;
        self.next_sub += 1;
        self.subs.push((id, pattern.clone()));
        (id, self.send(io, &Out::Subscribe { id, pattern }, 0))
    }

    /// The function `on()` returned.
    pub fn unsubscribe(&mut self, io: &mut Io, id: u32) -> Result<(), String> {
        self.subs.retain(|(s, _)| *s != id);
        self.send(io, &Out::Unsubscribe { id }, 0)
    }

    pub fn set(&mut self, io: &mut Io, address: Value, value: Value) -> Result<(), String> {
        self.send(io, &Out::Set { address, value }, 1)
    }

    pub fn emit(&mut self, io: &mut Io, address: Value, payload: Value) -> Result<(), String> {
        let payload = if payload.is_nullish() { Value::Null } else { payload };
        let timestamp = Value::Num(self.time(io));
        self.send(io, &Out::Event { address, payload: Some(payload), timestamp: Some(timestamp) }, 1)
    }

    pub fn stream(&mut self, io: &mut Io, address: Value, value: Value) -> Result<(), String> {
        let timestamp = Value::Num(self.time(io));
        self.send(io, &Out::Stream { address, value, timestamp }, 0)
    }

    /// `client.bundle(messages, at ? { at } : undefined)`, messages already made.
    pub fn bundle(&mut self, io: &mut Io, messages: Vec<Out>, at: Value) -> Result<(), String> {
        self.send(io, &Out::Bundle { timestamp: at, messages }, 2)
    }

    /// `client.cached(address)`.
    pub fn cached(&self, address: &Value) -> Option<Value> {
        match address {
            Value::Str(a) => self.params.get(a).cloned(),
            _ => None,
        }
    }

    /// `client.get(address)` when it isn't cached: get `get` waits for a `SNAPSHOT` (a later get of
    /// the same address takes its place). `Err`: the promise rejects at once (what `send` threw).
    pub fn get(&mut self, io: &mut Io, address: Value, get: u64) -> Result<(), String> {
        match self.pending.iter_mut().find(|(a, _)| same_key(a, &address)) {
            Some(slot) => slot.1 = get,
            None => self.pending.push((address.clone(), get)),
        }
        self.send(io, &Out::Get { address }, 0)
    }

    /// A get's five seconds ran out: `pendingGets.delete(address)`, whichever get holds it now.
    pub fn forget_get(&mut self, address: &Value) {
        self.pending.retain(|(a, _)| !same_key(a, address));
    }

    /// `client.close()`.
    pub fn close(&mut self, net: &mut dyn Net) {
        net.socket_close(self.socket);
        self.open = false;
        self.connected = false;
    }
}

/// A `Map` key: SameValueZero.
fn same_key(a: &Value, b: &Value) -> bool {
    latch_value::same_value_zero(a, b)
}

/// A decoded string field (the decoder always gives strings there).
fn text(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        v => latch_value::number::to_js_string(v),
    }
}

/// `{ ...v }`.
pub(super) fn spread(v: &Value) -> latch_value::Map {
    let mut map = latch_value::Map::new();
    match v {
        Value::Object(m) => {
            for (k, x) in m.iter() {
                object::set(&mut map, k.clone(), x.clone());
            }
        }
        Value::Array(items) => {
            for (i, x) in items.iter().enumerate() {
                object::set(&mut map, i.to_string(), x.clone());
            }
        }
        Value::Str(s) => {
            for (i, u) in s.encode_utf16().enumerate() {
                object::set(&mut map, i.to_string(), Value::Str(String::from_utf16_lossy(&[u])));
            }
        }
        _ => {}
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patterns_are_regular_expressions_unescaped() {
        let p = |s: &str| Value::Str(s.into());
        assert_eq!(matches(&p("/a/*/c"), "/a/b/c"), Ok(true));
        assert_eq!(matches(&p("/a/*/c"), "/a/b/b/c"), Ok(false));
        assert_eq!(matches(&p("/a/**"), "/a/b/c"), Ok(true));
        assert_eq!(matches(&p("/a.b"), "/aXb"), Ok(true));
        assert!(matches(&p("/a("), "/a(").is_err());
        assert!(matches(&Value::Num(5.0), "/5").is_err());
    }

    #[test]
    fn a_gesture_spreads_its_payload() {
        let s = |x: &str| Value::Str(x.into());
        assert_eq!(spread(&s("ab")).get("1"), Some(&s("b")));
        assert!(spread(&Value::Num(1.0)).is_empty());
    }
}
