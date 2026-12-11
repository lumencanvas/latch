//! Real connections for a host (`latch run --connections`): what the app's connections store and
//! adapters do (services/connections/adapters/MqttAdapter.ts), behind [`Net`]. MQTT only so far,
//! over TCP (`transport: "mqtt"`) or WebSocket (`"ws"`, the app's default), so one connections
//! file serves the browser and the binary alike.
//!
//! Each connection, once dialled, runs its client on a thread of its own. The thread files what
//! arrives (messages, for each listener; publishes settling; status) where the node takes it at
//! the start of its next frame, which is when the TypeScript node would first see it too.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use latch_core::net::{Connection, Fetched, Listener, Message, Mqtt, Net, Request, Settled, Status, Ticket};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Value, json};
use rumqttc::{Client, Event, MqttOptions, Outgoing, Packet, QoS, Transport};
use serde_json::Value as J;

/// One MQTT connection's settings: the app's `MqttConnectionConfig`, with its defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct MqttConfig {
    pub id: String,
    pub transport: String,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub client_id: String,
    pub username: String,
    pub password: String,
    pub keep_alive_s: u64,
    pub clean_session: bool,
    pub reconnect_delay_ms: u64,
}

impl MqttConfig {
    /// A config as the app saves it (`defaultConfig` fills what's missing).
    pub fn from_json(j: &J) -> Result<MqttConfig, String> {
        let id = j["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
        let text = |k: &str, d: &str| j[k].as_str().unwrap_or(d).to_owned();
        let num = |k: &str, d: u64| j[k].as_u64().unwrap_or(d);
        let port = num("port", 8083);
        Ok(MqttConfig {
            transport: text("transport", "ws"),
            host: text("host", "localhost"),
            port: u16::try_from(port).map_err(|_| format!("{id}: port {port}"))?,
            path: text("path", "/mqtt"),
            client_id: text("clientId", ""),
            username: text("username", ""),
            password: text("password", ""),
            keep_alive_s: num("keepAlive", 60),
            clean_session: j["cleanSession"].as_bool().unwrap_or(true),
            reconnect_delay_ms: num("reconnectDelay", 5000),
            id,
        })
    }

    fn options(&self) -> Result<MqttOptions, String> {
        let client_id = if self.client_id.is_empty() {
            format!("latch_{:08x}", std::process::id() ^ (self.id.len() as u32).rotate_left(16))
        } else {
            self.client_id.clone()
        };
        let mut o = match self.transport.as_str() {
            "mqtt" => MqttOptions::new(client_id, &self.host, self.port),
            "ws" => {
                let path = if self.path.starts_with('/') { self.path.clone() } else { format!("/{}", self.path) };
                let mut o = MqttOptions::new(client_id, format!("ws://{}:{}{path}", self.host, self.port), self.port);
                o.set_transport(Transport::Ws);
                o
            }
            other => return Err(format!("{}: transport {other} isn't supported natively yet (mqtt, ws)", self.id)),
        };
        o.set_keep_alive(Duration::from_secs(self.keep_alive_s.max(5)));
        o.set_clean_session(self.clean_session);
        if !self.username.is_empty() {
            o.set_credentials(&self.username, &self.password);
        }
        Ok(o)
    }
}

/// Read a connections file: a list of the app's connection configs, or `{ "connections": [...] }`.
/// Only MQTT ones are kept; the rest are named in the second list.
pub fn read_connections(text: &str) -> Result<(Vec<MqttConfig>, Vec<String>), String> {
    let doc: J = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let list = doc.get("connections").unwrap_or(&doc).as_array().ok_or("expected a list of connections")?;
    let mut mqtt = Vec::new();
    let mut skipped = Vec::new();
    for c in list {
        match c["protocol"].as_str() {
            Some("mqtt") => mqtt.push(MqttConfig::from_json(c)?),
            other => skipped.push(format!("{} ({})", c["id"].as_str().unwrap_or("?"), other.unwrap_or("no protocol"))),
        }
    }
    Ok((mqtt, skipped))
}

/// What a connection's thread and the nodes share.
#[derive(Default)]
struct Filed {
    status: Option<Status>,
    /// Each live listener's messages, until taken.
    listening: HashMap<Listener, Vec<Message>>,
    /// Topics to subscribe on each connect, as the adapter keeps them.
    subscriptions: Vec<(String, QoS)>,
    /// Publishes handed to the client, waiting for their packet id, in order.
    queued: VecDeque<(Ticket, QoS)>,
    /// QoS 1 and 2 publishes waiting for the broker, by packet id.
    acking: HashMap<u16, Ticket>,
    settled: HashMap<Ticket, Settled>,
}

struct LiveConn {
    config: MqttConfig,
    filed: Arc<Mutex<Filed>>,
    client: Option<Client>,
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
}

fn lock(filed: &Mutex<Filed>) -> MutexGuard<'_, Filed> {
    filed.lock().unwrap_or_else(|e| e.into_inner())
}

impl LiveConn {
    fn status(&self) -> Status {
        lock(&self.filed).status.unwrap_or(Status::Disconnected)
    }
}

/// A host's real connections.
pub struct LiveNet {
    conns: Vec<LiveConn>,
    current: HashMap<String, usize>,
    /// Each listener's connection.
    listeners: Vec<usize>,
    /// Each publish's connection.
    tickets: Vec<usize>,
    seq: Arc<AtomicU64>,
    /// Each fetch's end, filed by its thread; taken once.
    fetches: Vec<Arc<Mutex<Option<Fetched>>>>,
    selected: usize,
}

impl LiveNet {
    pub fn new(configs: Vec<MqttConfig>) -> LiveNet {
        let mut net = LiveNet {
            conns: Vec::new(),
            current: HashMap::new(),
            listeners: Vec::new(),
            tickets: Vec::new(),
            seq: Arc::default(),
            fetches: Vec::new(),
            selected: 0,
        };
        for config in configs {
            net.current.insert(config.id.clone(), net.conns.len());
            net.conns.push(LiveConn {
                config,
                filed: Arc::default(),
                client: None,
                thread: None,
                stop: Arc::default(),
            });
        }
        net
    }

    fn conn(&mut self) -> &mut LiveConn {
        &mut self.conns[self.selected]
    }
}

impl Drop for LiveNet {
    fn drop(&mut self) {
        for c in &mut self.conns {
            c.stop.store(true, Ordering::Relaxed);
            if let Some(client) = &c.client {
                let _ = client.try_disconnect();
            }
        }
        for c in &mut self.conns {
            if let Some(t) = c.thread.take() {
                let _ = t.join();
            }
        }
    }
}

/// A payload as the adapter reads it: text, parsed as JSON when it is JSON.
fn read_payload(bytes: &[u8]) -> Value {
    let text = String::from_utf8_lossy(bytes);
    json::parse(&text).unwrap_or_else(|_| Value::Str(text.into_owned()))
}

/// What the adapter sends: a string as it is, anything else as `JSON.stringify` writes it.
fn write_payload(data: &Value) -> String {
    match data {
        Value::Str(s) => s.clone(),
        other => json::stringify(other).unwrap_or_default(),
    }
}

fn qos(v: &Value) -> QoS {
    match to_number(v) {
        1.0 => QoS::AtLeastOnce,
        2.0 => QoS::ExactlyOnce,
        _ => QoS::AtMostOnce,
    }
}

/// The client's thread: drives the connection, files what arrives, reconnects after a delay.
fn run(
    client: Client,
    mut connection: rumqttc::Connection,
    filed: Arc<Mutex<Filed>>,
    seq: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
    delay: Duration,
) {
    let settle = |f: &mut Filed, ticket: Ticket, result: Result<(), String>| {
        f.settled.insert(ticket, Settled { seq: seq.fetch_add(1, Ordering::Relaxed), result });
    };
    for event in connection.iter() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let mut f = lock(&filed);
        match event {
            Ok(Event::Incoming(Packet::ConnAck(_))) => {
                f.status = Some(Status::Connected);
                for (topic, q) in &f.subscriptions {
                    let _ = client.try_subscribe(topic.clone(), *q);
                }
            }
            Ok(Event::Incoming(Packet::Publish(p))) => {
                let message = Message { topic: Some(p.topic.clone()), data: read_payload(&p.payload) };
                for kept in f.listening.values_mut() {
                    kept.push(message.clone());
                }
            }
            Ok(Event::Outgoing(Outgoing::Publish(pkid))) => {
                // A QoS 1/2 publish sent again after a reconnect keeps its id; it's no new one.
                if pkid != 0 && f.acking.contains_key(&pkid) {
                    continue;
                }
                if let Some((ticket, q)) = f.queued.pop_front() {
                    if q == QoS::AtMostOnce {
                        settle(&mut f, ticket, Ok(()));
                    } else {
                        f.acking.insert(pkid, ticket);
                    }
                }
            }
            Ok(Event::Incoming(Packet::PubAck(a))) => {
                if let Some(t) = f.acking.remove(&a.pkid) {
                    settle(&mut f, t, Ok(()));
                }
            }
            Ok(Event::Incoming(Packet::PubComp(c))) => {
                if let Some(t) = f.acking.remove(&c.pkid) {
                    settle(&mut f, t, Ok(()));
                }
            }
            Ok(Event::Incoming(Packet::Disconnect)) => f.status = Some(Status::Reconnecting),
            Ok(_) => {}
            Err(e) => {
                f.status = Some(Status::Reconnecting);
                drop(f);
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                eprintln!("latch: mqtt: {e}; trying again in {}s", delay.as_secs_f64());
                std::thread::sleep(delay);
            }
        }
    }
    lock(&filed).status = Some(Status::Disconnected);
}

/// `fetch`'s method normalization: these six, in any case, are sent upper-cased.
fn method_name(method: &Value) -> String {
    let m = to_js_string(method);
    let upper = m.to_ascii_uppercase();
    if ["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"].contains(&upper.as_str()) { upper } else { m }
}

/// The node's timeout as `setTimeout` reads it: a number of ms, anything not a positive number 0.
fn timeout_ms(timeout: &Value) -> u64 {
    let ms = to_number(timeout);
    if ms > 0.0 { ms.min(u32::MAX as f64) as u64 } else { 0 }
}

/// Send one request, as `fetch` would, and say how it ended.
fn send(r: &Request) -> Fetched {
    // What the browser says for a request that never got a response.
    let failed = || Fetched::Failed("Failed to fetch".into());
    let mut builder = ureq::http::Request::builder().method(method_name(&r.method).as_str()).uri(&r.url);
    if let Value::Object(headers) = &r.headers {
        for (k, v) in headers.iter() {
            builder = builder.header(k.as_str(), to_js_string(v));
        }
    }
    let Ok(request) = builder.body(r.body.clone().unwrap_or_default()) else { return failed() };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_millis(timeout_ms(&r.timeout).max(1))))
        .build()
        .into();
    match agent.run(request) {
        Ok(mut response) => {
            let status = f64::from(response.status().as_u16());
            let content_type =
                response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
            match response.body_mut().read_to_vec() {
                Ok(bytes) => {
                    Fetched::Response { status, content_type, text: String::from_utf8_lossy(&bytes).into_owned() }
                }
                Err(ureq::Error::Timeout(_)) => Fetched::TimedOut,
                Err(_) => failed(),
            }
        }
        Err(ureq::Error::Timeout(_)) => Fetched::TimedOut,
        Err(_) => failed(),
    }
}

impl Net for LiveNet {
    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
        self.selected = *self.current.get(id)?;
        Some(self)
    }

    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        self.selected = *self.listeners.get(listener as usize)?;
        Some(self)
    }

    fn take(&mut self, listener: Listener) -> Vec<Message> {
        let Some(&c) = self.listeners.get(listener as usize) else { return Vec::new() };
        lock(&self.conns[c].filed).listening.get_mut(&listener).map(std::mem::take).unwrap_or_default()
    }

    fn unlisten(&mut self, listener: Listener) {
        if let Some(&c) = self.listeners.get(listener as usize) {
            lock(&self.conns[c].filed).listening.remove(&listener);
        }
    }

    fn settled(&mut self, ticket: Ticket) -> Option<Settled> {
        let c = *self.tickets.get(ticket as usize)?;
        lock(&self.conns[c].filed).settled.remove(&ticket)
    }

    fn fetch(&mut self, request: Request) -> Ticket {
        let slot = Arc::new(Mutex::new(None));
        self.fetches.push(slot.clone());
        std::thread::spawn(move || {
            let fetched = send(&request);
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(fetched);
        });
        (self.fetches.len() - 1) as Ticket
    }

    fn fetched(&mut self, ticket: Ticket) -> Option<Fetched> {
        self.fetches.get(ticket as usize)?.lock().unwrap_or_else(|e| e.into_inner()).take()
    }

    /// The request runs on to its end on its thread; its result is never asked for.
    fn cancel(&mut self, _ticket: Ticket) {}

    /// No HTTP connections natively yet: nothing is asked of one.
    fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        None
    }
}

impl Connection for LiveNet {
    fn protocol(&self) -> &str {
        "mqtt"
    }

    fn status(&self) -> Status {
        self.conns[self.selected].status()
    }

    /// The adapter's state machine takes a connect only from disconnected or error.
    fn can_connect(&self) -> bool {
        matches!(self.status(), Status::Disconnected | Status::Error)
    }

    fn dial(&mut self) {
        let seq = self.seq.clone();
        let c = self.conn();
        if c.thread.is_some() {
            return; // its thread reconnects on its own
        }
        let options = match c.config.options() {
            Ok(o) => o,
            Err(e) => {
                eprintln!("latch: {e}");
                lock(&c.filed).status = Some(Status::Error);
                return;
            }
        };
        let (client, connection) = Client::new(options, 64);
        lock(&c.filed).status = Some(Status::Connecting);
        let (filed, stop, delay) =
            (c.filed.clone(), c.stop.clone(), Duration::from_millis(c.config.reconnect_delay_ms.max(100)));
        let thread_client = client.clone();
        c.client = Some(client);
        c.thread = Some(std::thread::spawn(move || run(thread_client, connection, filed, seq, stop, delay)));
    }

    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        Some(self)
    }
}

/// A topic as the adapter would pass it on: a string. Anything else mqtt.js refuses.
fn topic_text(topic: &Value) -> Option<&str> {
    match topic {
        Value::Str(s) if !s.is_empty() => Some(s),
        _ => None,
    }
}

impl Mqtt for LiveNet {
    fn subscribe(&mut self, topic: &Value, q: &Value) {
        let Some(topic) = topic_text(topic) else { return };
        let q = qos(q);
        let c = self.conn();
        let mut f = lock(&c.filed);
        f.subscriptions.retain(|(t, _)| t != topic);
        f.subscriptions.push((topic.to_owned(), q));
        if f.status == Some(Status::Connected)
            && let Some(client) = &c.client
        {
            let _ = client.try_subscribe(topic, q);
        }
    }

    fn unsubscribe(&mut self, topic: &Value) {
        let Some(topic) = topic_text(topic) else { return };
        let c = self.conn();
        let mut f = lock(&c.filed);
        f.subscriptions.retain(|(t, _)| t != topic);
        if f.status == Some(Status::Connected)
            && let Some(client) = &c.client
        {
            let _ = client.try_unsubscribe(topic);
        }
    }

    fn listen(&mut self) -> Listener {
        let n = self.listeners.len() as Listener;
        self.listeners.push(self.selected);
        lock(&self.conn().filed).listening.insert(n, Vec::new());
        n
    }

    /// Not connected, the adapter throws and the node logs it: the ticket then never settles.
    fn publish(&mut self, topic: &Value, data: &Value, q: &Value) -> Ticket {
        let ticket = self.tickets.len() as Ticket;
        self.tickets.push(self.selected);
        let seq = self.seq.clone();
        let c = self.conn();
        let mut f = lock(&c.filed);
        let (Some(topic), Some(client), Some(Status::Connected)) = (topic_text(topic), &c.client, f.status) else {
            return ticket;
        };
        let q = qos(q);
        // Queued before the request, so the thread can't see the packet before the ticket.
        f.queued.push_back((ticket, q));
        if let Err(e) = client.try_publish(topic, q, false, write_payload(data)) {
            f.queued.pop_back();
            f.settled.insert(ticket, Settled { seq: seq.fetch_add(1, Ordering::Relaxed), result: Err(e.to_string()) });
        }
        ticket
    }
}
