//! One CLASP client as `@clasp-to/core` 4.4.0's `Clasp` class runs (what the nodes use of it), on a
//! socket the node owns: the handshake (`HELLO`, then waiting for `WELCOME`; a token the router
//! refuses with ERROR 300 or 302 rejects with that error), the parameter cache, subscriptions and
//! the order their callbacks run in (a SNAPSHOT doesn't repeat a value a subscription already had,
//! until the next WELCOME), `get` (one id per GET, sent with it only to a router whose WELCOME
//! lists `getid`; ERROR 201 ends it with no value), `time()`, and answering `PING`. A connect that
//! fails closes its socket, as `ClaspBuilder.connect` does.
//!
//! Callbacks come back as [`Note`]s for the caller to run, in the order the library would have
//! called them. Matching that throws in the library (a subscription whose pattern isn't a string)
//! ends that message's handling there, as the exception does: later subscribers, the rest of a
//! bundle, and the GETs a SNAPSHOT would have ended never hear of it. (A callback that throws no
//! longer stops the others in 4.4.0; the callbacks here don't throw.)

use super::codec::{self, Out};
use latch_core::net::{Net, SocketEvent, Ticket};
use latch_value::number::{to_js_string, to_number};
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
    /// Pending get `get` ended: `client.get()`'s promise resolves with the value, or rejects.
    Got { get: u64, result: Result<Value, String> },
    /// `ws.onclose` after the handshake: the `onDisconnect` callbacks.
    Closed,
}

/// `ERROR` codes: a refused token (300, 302) and a GET for an address with no value (201).
const TOKEN_REFUSED: [f64; 2] = [300.0, 302.0];
const ADDRESS_NOT_FOUND: f64 = 201.0;

/// A subscription: its id, pattern, and `since` (the `arrivals` count when it was made).
#[derive(Clone)]
struct Sub {
    id: u32,
    pattern: Value,
    since: u64,
}

/// A GET waiting for its reply (`pendingGets.waiting`): the client's id for it, the address, and
/// the caller's get it ends.
struct Waiting {
    id: u32,
    address: Value,
    get: u64,
}

pub struct Client {
    /// Unique among the clients a pool makes: `connection.client === askedClient`.
    pub id: u64,
    pub socket: Ticket,
    /// `this.ws` is set (`close()` and a timed-out connect clear it).
    ws: bool,
    /// `ws.readyState === OPEN`, with `ws` still set.
    open: bool,
    /// `client.connected`.
    pub connected: bool,
    /// `client.session`: `null` until a `WELCOME`.
    pub session: Value,
    offset: f64,
    params: HashMap<String, Value>,
    /// `paramArrivals`: each cached param's revision and when it arrived, on the `arrivals` count.
    arrived: HashMap<String, (Value, u64)>,
    arrivals: u64,
    /// `loggedHigh`: the highest LOGGED sequence given to plain subscriptions.
    logged_high: f64,
    /// `subscriptions`, in the order a `Map` keeps them.
    subs: Vec<Sub>,
    /// `nextId`: subscriptions and GETs number from one counter.
    next_id: u32,
    /// `pendingGets.waiting`, in the order a `Map` keeps them.
    waiting: Vec<Waiting>,
    /// `pendingGets.correlated`: the last WELCOME listed `getid`.
    correlated: bool,
    /// `refusal`: what a refused token got before `WELCOME`.
    refusal: Option<String>,
    pub handshake: Handshake,
    name: Value,
    token: Value,
}

/// The TypeError `pattern.startsWith(...)` throws on a pattern that isn't a string.
fn not_a_string(pattern: &Value) -> String {
    match pattern {
        Value::Undefined => "Cannot read properties of undefined (reading 'startsWith')".into(),
        Value::Null => "Cannot read properties of null (reading 'startsWith')".into(),
        _ => "pattern.startsWith is not a function".into(),
    }
}

/// `new WebSocket(url)`'s URL check, as the browser (and the test fake) make it.
fn check_url(url: &str) -> Result<(), String> {
    url::Url::parse(url)
        .map(|_| ())
        .map_err(|_| format!("Failed to construct 'WebSocket': The URL '{url}' is invalid."))
}

/// `matchPattern(pattern, address)` (`pattern.ts`): `*` is any one segment (an empty one too), a
/// whole `/**` any number of them (at the end, the slash and what follows), the rest literal. A
/// pattern without a leading slash matches only addresses without one. `Err` where the library
/// throws (a pattern that isn't a string).
pub fn matches(pattern: &Value, address: &str) -> Result<bool, String> {
    let Value::Str(p) = pattern else {
        return Err(not_a_string(pattern));
    };
    if !p.is_empty() && !p.starts_with('/') {
        return Ok(!address.is_empty()
            && !address.starts_with('/')
            && pattern_regex(&format!("/{p}"))?.test(&format!("/{address}")));
    }
    Ok(pattern_regex(p)?.test(address))
}

/// `patternRegex(pattern)`.
fn pattern_regex(pattern: &str) -> Result<RegExp, String> {
    let c: Vec<char> = pattern.chars().collect();
    let whole_globstar = |at: usize| c[at..].starts_with(&['/', '*', '*']) && (at + 3 == c.len() || c[at + 3] == '/');
    let mut regex = String::new();
    let mut i = 0;
    while i < c.len() {
        if whole_globstar(i) {
            while i < c.len() && whole_globstar(i) {
                i += 3;
            }
            regex.push_str(if i == c.len() { "/.*" } else { "(?:/.*)?" });
        } else if c[i] == '*' {
            regex.push_str("[^/]*");
            while i < c.len() && c[i] == '*' {
                i += 1;
            }
        } else {
            if ".+?^${}()|[]\\".contains(c[i]) {
                regex.push('\\');
            }
            regex.push(c[i]);
            i += 1;
        }
    }
    RegExp::new(&format!("^{regex}$"), "")
}

/// `sameValue(a, b)` (`same-value.ts`): `===`, `NaN` the same as itself, and arrays, bytes and
/// plain objects compared by what they hold.
pub fn same_value(a: &Value, b: &Value) -> bool {
    if strict_eq(a, b) {
        return true;
    }
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x.is_nan() && y.is_nan(),
        (Value::Bytes(x), Value::Bytes(y)) => x == y,
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| same_value(p, q))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same_value(v, w)))
        }
        _ => false,
    }
}

impl Client {
    /// `new Clasp(url, { name, token, reconnect: false }).connect()`, up to the socket: `Err` where
    /// `new WebSocket` throws (no socket is made then).
    pub fn open(id: u64, net: &mut dyn Net, url: &Value, name: Value, token: Value) -> Result<Client, String> {
        let url = to_js_string(url);
        check_url(&url)?;
        let socket = net.socket_open(&url, Some("clasp"));
        Ok(Client {
            id,
            socket,
            ws: true,
            open: false,
            connected: false,
            session: Value::Null,
            offset: 0.0,
            params: HashMap::new(),
            arrived: HashMap::new(),
            arrivals: 0,
            logged_high: 0.0,
            subs: Vec::new(),
            next_id: 1,
            waiting: Vec::new(),
            correlated: false,
            refusal: None,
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

    /// The socket's handlers for what happened on it (`events`), in order. A connect these end
    /// unwelcomed closes the socket (`ClaspBuilder.connect`'s catch).
    pub fn feed(&mut self, io: &mut Io, events: Vec<SocketEvent>) -> Vec<Note> {
        let dialling = self.handshake == Handshake::Waiting;
        let mut notes = Vec::new();
        for e in events {
            match e {
                SocketEvent::Open => {
                    self.open = true;
                    // `sendHello()`: a throw here (a name past the buffer) leaves the handler.
                    // The client's features, then the two `sendHello` adds: `notfound`, `noack`.
                    let features = ["param", "event", "stream", "notfound", "noack"].map(|f| Value::Str(f.into()));
                    let hello = Out::Hello {
                        name: self.name.clone(),
                        token: self.token.clone(),
                        features: Value::Array(Arc::new(features.to_vec())),
                    };
                    let _ = self.send(io, &hello, 0);
                }
                SocketEvent::Message(bytes) => {
                    let Ok(m) = codec::decode(&bytes) else { continue };
                    let _ = self.handle(io, &m, &mut notes);
                    if self.handshake != Handshake::Waiting {
                        continue;
                    }
                    match object::get(&m, "type").as_ref() {
                        Value::Str(t) if t == "ERROR" => {
                            let code = to_number(&object::get(&m, "code"));
                            if TOKEN_REFUSED.contains(&code) {
                                let message = to_js_string(&object::get(&m, "message"));
                                self.refusal =
                                    Some(format!("CLASP error {}: {message}", to_js_string(&Value::Num(code))));
                            }
                        }
                        Value::Str(t) if t == "WELCOME" => {
                            self.handshake = Handshake::Welcomed;
                            self.connected = true;
                        }
                        _ => {}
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
                        let why = self.refusal.take().unwrap_or_else(|| "Connection closed before WELCOME".into());
                        self.handshake = Handshake::Failed(why);
                    }
                }
            }
        }
        if dialling && matches!(self.handshake, Handshake::Failed(_)) {
            self.close(io.net);
        }
        notes
    }

    /// The subscriptions matching `address`, in order, each told; `arrived_at`: a value they may
    /// already have (those made before it arrived are skipped). `Err` where matching throws.
    fn notify(
        &self,
        address: &str,
        value: &Value,
        arrived_at: Option<u64>,
        notes: &mut Vec<Note>,
    ) -> Result<(), String> {
        for sub in &self.subs {
            if arrived_at.is_some_and(|at| sub.since < at) {
                continue;
            }
            if matches(&sub.pattern, address)? {
                notes.push(Note::Matched { sub: sub.id, value: value.clone(), address: address.to_owned() });
            }
        }
        Ok(())
    }

    /// `cacheParam`.
    fn cache(&mut self, address: &str, value: Value, revision: Value) {
        self.params.insert(address.to_owned(), value);
        self.arrivals += 1;
        self.arrived.insert(address.to_owned(), (revision, self.arrivals));
    }

    /// `handleMessage`.
    fn handle(&mut self, io: &mut Io, m: &Value, notes: &mut Vec<Note>) -> Result<(), String> {
        let get = |k: &str| object::get(m, k).into_owned();
        let Value::Str(kind) = get("type") else { return Ok(()) };
        match kind.as_str() {
            "WELCOME" => {
                self.session = get("session");
                let time = to_number(&get("time"));
                self.offset = time - io.date_now() * 1e3;
                self.correlated = match get("features") {
                    Value::Array(f) => f.iter().any(|x| matches!(x, Value::Str(s) if s == "getid")),
                    _ => false,
                };
                self.arrived.clear();
            }
            "SET" => {
                let (address, value) = (text(&get("address")), get("value"));
                self.cache(&address, value.clone(), get("revision"));
                self.notify(&address, &value, None, notes)?;
            }
            "SNAPSHOT" => {
                let Value::Array(params) = get("params") else { return Ok(()) };
                for p in params.iter() {
                    let address = text(&object::get(p, "address"));
                    let value = object::get(p, "value").into_owned();
                    let revision = object::get(p, "revision").into_owned();
                    let held = self.arrived.get(&address).cloned();
                    let unchanged = held.as_ref().is_some_and(|(r, _)| strict_eq(r, &revision))
                        && self.params.get(&address).is_some_and(|v| same_value(v, &value));
                    self.cache(&address, value.clone(), revision);
                    let arrived_at = if unchanged { held.map(|(_, at)| at) } else { None };
                    self.notify(&address, &value, arrived_at, notes)?;
                }
                self.snapshot_gets(&params, &get("correlationId"), notes);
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
                    value_or_payload(m)
                };
                self.notify(&text(&get("address")), &value, None, notes)?;
            }
            "LOGGED" => {
                // Only resumable subscriptions (which the nodes don't make) are logged; a plain one
                // hears each sequence once.
                let publish = get("publish");
                let value = value_or_payload(&publish);
                let address = text(&object::get(&publish, "address"));
                let seq = to_number(&get("seq"));
                let fresh = seq > self.logged_high;
                for sub in &self.subs {
                    if matches(&sub.pattern, &address)? && fresh {
                        notes.push(Note::Matched { sub: sub.id, value: value.clone(), address: address.clone() });
                    }
                }
                self.logged_high = self.logged_high.max(seq);
            }
            "ERROR" => self.error_gets(m, notes),
            "PING" => self.send(io, &Out::Pong, 0)?,
            "SYNC" => {
                let (t1, t2, t3) = (get("t1"), get("t2"), get("t3"));
                if !matches!(t2, Value::Undefined) && !matches!(t3, Value::Undefined) {
                    let t4 = io.date_now() * 1e3;
                    let round_trip = t4 - to_number(&t1) - (to_number(&t3) - to_number(&t2));
                    self.offset = to_number(&t2) - to_number(&t1) - round_trip / 2.0;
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

    /// `pendingGets.take(id)`.
    fn take(&mut self, id: &Value) -> Option<Waiting> {
        let Value::Num(id) = id else { return None };
        let at = self.waiting.iter().position(|w| f64::from(w.id) == *id)?;
        Some(self.waiting.remove(at))
    }

    /// `pendingGets.takeAll(address)`, in the order they were asked.
    fn take_all(&mut self, address: &Value) -> Vec<Waiting> {
        let (ended, kept) = std::mem::take(&mut self.waiting).into_iter().partition(|w| strict_eq(&w.address, address));
        self.waiting = kept;
        ended
    }

    /// `pendingGets.snapshot(snapshot)`: the GET a correlated SNAPSHOT answers, or (from a router
    /// without ids) every GET for each address it holds.
    fn snapshot_gets(&mut self, params: &[Value], correlation: &Value, notes: &mut Vec<Note>) {
        if !matches!(correlation, Value::Undefined) {
            if let Some(w) = self.take(correlation) {
                let value = params
                    .iter()
                    .find(|p| strict_eq(&object::get(p, "address"), &w.address))
                    .map_or(Value::Undefined, |p| object::get(p, "value").into_owned());
                notes.push(resolved(w, value));
            }
        } else if !self.correlated {
            for p in params {
                let value = object::get(p, "value").into_owned();
                for w in self.take_all(&object::get(p, "address")) {
                    notes.push(resolved(w, value.clone()));
                }
            }
        }
    }

    /// `pendingGets.error(error)`: ERROR 201 ends a GET with no value; another code carrying a
    /// GET's id refuses it.
    fn error_gets(&mut self, m: &Value, notes: &mut Vec<Note>) {
        let get = |k: &str| object::get(m, k).into_owned();
        let code = get("code");
        let not_found = matches!(code, Value::Num(c) if c == ADDRESS_NOT_FOUND);
        let end = |w: Waiting| {
            if not_found {
                resolved(w, Value::Undefined)
            } else {
                let why = format!(
                    "GET {} refused ({}): {}",
                    to_js_string(&w.address),
                    to_js_string(&code),
                    to_js_string(&get("message"))
                );
                Note::Got { get: w.get, result: Err(why) }
            }
        };
        if self.correlated {
            if let Some(w) = self.take(&get("correlationId")) {
                notes.push(end(w));
            }
        } else if not_found && !matches!(get("address"), Value::Undefined) {
            for w in self.take_all(&get("address")) {
                notes.push(end(w));
            }
        }
    }

    /// `client.time()`: microseconds on the relay's clock.
    pub fn time(&self, io: &mut Io) -> f64 {
        io.date_now() * 1e3 + self.offset
    }

    /// `client.on(pattern, cb)`: the subscription's id, and whether `send` threw (the callback is
    /// registered before it sends, so it stays either way).
    pub fn subscribe(&mut self, io: &mut Io, pattern: Value) -> (u32, Result<(), String>) {
        let id = self.next_id;
        self.next_id += 1;
        self.subs.push(Sub { id, pattern: pattern.clone(), since: self.arrivals });
        (id, self.send(io, &Out::Subscribe { id, pattern }, 0))
    }

    /// The function `on()` returned.
    pub fn unsubscribe(&mut self, io: &mut Io, id: u32) -> Result<(), String> {
        self.subs.retain(|s| s.id != id);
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

    /// `client.get(address)`: `Ok(Some(v))`, a cached value a subscription keeps current (the
    /// promise resolves with it); `Ok(None)`, a GET sent, ended later by a [`Note::Got`] (or the
    /// caller's five seconds); `Err`, the promise rejects (what matching or `send` threw).
    pub fn get(&mut self, io: &mut Io, address: Value, get: u64) -> Result<Option<Value>, String> {
        if let Value::Str(a) = &address
            && let Some(v) = self.params.get(a)
        {
            // `keptCurrent`: a subscription matching it (none of the nodes' has an epsilon).
            for sub in &self.subs {
                if matches(&sub.pattern, a)? {
                    return Ok(Some(v.clone()));
                }
            }
        }
        let id = self.next_id;
        self.next_id += 1;
        let correlation = self.correlated.then_some(id);
        self.waiting.push(Waiting { id, address: address.clone(), get });
        match self.send(io, &Out::Get { address, correlation }, 0) {
            Ok(()) => Ok(None),
            Err(e) => {
                // The promise has rejected: no reply can end it now.
                self.waiting.retain(|w| w.id != id);
                Err(e)
            }
        }
    }

    /// A get's five seconds ran out: `pendingGets.close(id)`.
    pub fn forget_get(&mut self, get: u64) {
        self.waiting.retain(|w| w.get != get);
    }

    /// `client.close()`: `this.ws?.close(); this.ws = null`.
    pub fn close(&mut self, net: &mut dyn Net) {
        if self.ws {
            net.socket_close(self.socket);
        }
        self.ws = false;
        self.open = false;
        self.connected = false;
    }
}

/// What `get()` makes of a GET's reply: `undefined` is "No value at …".
fn resolved(w: Waiting, value: Value) -> Note {
    let result = match value {
        Value::Undefined => Err(format!("No value at {}", to_js_string(&w.address))),
        v => Ok(v),
    };
    Note::Got { get: w.get, result }
}

/// `value ?? payload ?? null`.
fn value_or_payload(m: &Value) -> Value {
    match (object::get(m, "value").into_owned(), object::get(m, "payload").into_owned()) {
        (v, _) if !v.is_nullish() => v,
        (_, p) if !p.is_nullish() => p,
        _ => Value::Null,
    }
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

    fn p(s: &str) -> Value {
        Value::Str(s.into())
    }

    #[test]
    fn patterns_match_as_the_library_does() {
        let m = |pattern: &str, address: &str| matches(&p(pattern), address).unwrap();
        assert!(m("/a/*/c", "/a/b/c"));
        assert!(m("/a/*/c", "/a//c"), "* is any one segment, an empty one too");
        assert!(!m("/a/*/c", "/a/b/b/c"));
        assert!(m("/a/**", "/a/b/c"));
        assert!(m("/a/**", "/a/"));
        assert!(!m("/a/**", "/a"), "a trailing /** needs the slash");
        assert!(m("/a/**/c", "/a/c"), "a /** inside may be no segments");
        assert!(m("/a/**/c", "/a/x/y/c"));
        assert!(m("/**", "/"));
        assert!(!m("/a.b", "/aXb"), "the rest is literal");
        assert!(m("/a(", "/a("));
        assert!(m("/a**", "/abc"), "a ** that isn't a whole segment is a *");
        assert!(!m("/a**", "/a/b"));
        assert!(m("a/*", "a/b"), "no leading slash: addresses without one");
        assert!(!m("a/*", "/a/b"));
        assert!(!m("a", ""));
        assert!(m("", ""));
        assert!(!m("", "/"));
    }

    #[test]
    fn a_pattern_that_isnt_a_string_throws() {
        assert_eq!(matches(&Value::Num(5.0), "/5"), Err("pattern.startsWith is not a function".into()));
        assert!(matches(&Value::Null, "/").unwrap_err().contains("of null"));
    }

    #[test]
    fn same_value_compares_what_values_hold() {
        let arr = |v: Vec<Value>| Value::Array(Arc::new(v));
        assert!(same_value(&Value::Num(f64::NAN), &Value::Num(f64::NAN)));
        assert!(same_value(&arr(vec![Value::Num(1.0)]), &arr(vec![Value::Num(1.0)])));
        assert!(!same_value(&arr(vec![Value::Num(1.0)]), &arr(vec![Value::Num(2.0)])));
        assert!(same_value(&Value::bytes(vec![1, 2]), &Value::bytes(vec![1, 2])));
        assert!(!same_value(&Value::Str("1".into()), &Value::Num(1.0)));
        assert!(!same_value(&Value::Null, &Value::Undefined));
    }

    #[test]
    fn a_gesture_spreads_its_payload() {
        let s = |x: &str| Value::Str(x.into());
        assert_eq!(spread(&s("ab")).get("1"), Some(&s("b")));
        assert!(spread(&Value::Num(1.0)).is_empty());
    }
}
