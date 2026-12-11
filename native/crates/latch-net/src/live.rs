//! Real connections for a host (`latch run --connections`): what the app's connections store and
//! adapters do (services/connections/adapters/MqttAdapter.ts, HttpAdapter.ts), behind [`Net`].
//! MQTT over TCP (`transport: "mqtt"`) or WebSocket (`"ws"`, the app's default), HTTP
//! connections (base URL, headers, templates) and WebSocket connections (`ws://`), so one connections file serves the browser and the
//! binary alike. Direct fetches (HTTP Request with a full URL) need no connection.
//!
//! Each connection, once dialled, runs its client on a thread of its own. The thread files what
//! arrives (messages, for each listener; publishes settling; status) where the node takes it at
//! the start of its next frame, which is when the TypeScript node would first see it too.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use crate::http_conn;
use latch_core::net::{
    Connection, Fetched, Http, Listener, Message, Mqtt, Net, Request, Settled, Socket, Status, Ticket,
};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Value, json};
use rumqttc::{Client, Event, MqttOptions, Outgoing, Packet, QoS, Transport};
use serde_json::Value as J;
use std::sync::mpsc;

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

/// One HTTP connection: the app's `HttpConnectionConfig` as saved, which `http_conn` reads as the
/// adapter does (its fields are read when used, not checked up front).
#[derive(Debug, Clone, PartialEq)]
pub struct HttpConfig {
    pub id: String,
    pub config: Value,
}

/// One WebSocket connection: the app's `WebSocketConnectionConfig`, with its defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct WsConfig {
    pub id: String,
    pub url: String,
    pub protocols: Vec<String>,
    pub auto_reconnect: bool,
    pub reconnect_delay_ms: u64,
}

impl WsConfig {
    pub fn from_json(j: &J) -> Result<WsConfig, String> {
        let id = j["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
        let protocols = match &j["protocols"] {
            J::Array(items) => items.iter().filter_map(|p| p.as_str().map(str::to_owned)).collect(),
            _ => Vec::new(),
        };
        Ok(WsConfig {
            url: j["url"].as_str().unwrap_or("ws://localhost:8080").to_owned(),
            protocols,
            auto_reconnect: j["autoReconnect"].as_bool().unwrap_or(true),
            reconnect_delay_ms: j["reconnectDelay"].as_u64().unwrap_or(5000),
            id,
        })
    }
}

/// A connection the host can run.
#[derive(Debug, Clone, PartialEq)]
pub enum LiveConfig {
    Mqtt(MqttConfig),
    Http(HttpConfig),
    WebSocket(WsConfig),
}

impl LiveConfig {
    pub fn id(&self) -> &str {
        match self {
            LiveConfig::Mqtt(c) => &c.id,
            LiveConfig::Http(c) => &c.id,
            LiveConfig::WebSocket(c) => &c.id,
        }
    }
}

/// Read a connections file: a list of the app's connection configs, or `{ "connections": [...] }`.
/// MQTT, HTTP and WebSocket ones are kept; the rest are named in the second list.
pub fn read_connections(text: &str) -> Result<(Vec<LiveConfig>, Vec<String>), String> {
    let doc: J = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let list = doc.get("connections").unwrap_or(&doc).as_array().ok_or("expected a list of connections")?;
    let mut kept = Vec::new();
    let mut skipped = Vec::new();
    for c in list {
        match c["protocol"].as_str() {
            Some("mqtt") => kept.push(LiveConfig::Mqtt(MqttConfig::from_json(c)?)),
            Some("websocket") => kept.push(LiveConfig::WebSocket(WsConfig::from_json(c)?)),
            Some("http") => {
                let id = c["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
                let config = json::parse(&c.to_string()).map_err(|e| format!("{id}: {e}"))?;
                kept.push(LiveConfig::Http(HttpConfig { id, config }));
            }
            other => skipped.push(format!("{} ({})", c["id"].as_str().unwrap_or("?"), other.unwrap_or("no protocol"))),
        }
    }
    Ok((kept, skipped))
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
    config: LiveConfig,
    filed: Arc<Mutex<Filed>>,
    client: Option<Client>,
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    /// A WebSocket connection's way to its thread: what the nodes send.
    outgoing: Option<mpsc::Sender<String>>,
}

fn lock(filed: &Mutex<Filed>) -> MutexGuard<'_, Filed> {
    filed.lock().unwrap_or_else(|e| e.into_inner())
}

impl LiveConn {
    fn status(&self) -> Status {
        lock(&self.filed).status.unwrap_or(Status::Disconnected)
    }
}

/// Where a request's thread files how it ended, for the node to take once.
type Slot<T> = Arc<Mutex<Option<T>>>;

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
    fetches: Vec<Slot<Fetched>>,
    /// Each request through an HTTP connection: how it ended, filed by its thread; taken once.
    answers: Vec<Slot<Result<Value, String>>>,
    selected: usize,
}

impl LiveNet {
    pub fn new(configs: Vec<LiveConfig>) -> LiveNet {
        let mut net = LiveNet {
            conns: Vec::new(),
            current: HashMap::new(),
            listeners: Vec::new(),
            tickets: Vec::new(),
            seq: Arc::default(),
            fetches: Vec::new(),
            answers: Vec::new(),
            selected: 0,
        };
        for config in configs {
            net.current.insert(config.id().to_owned(), net.conns.len());
            net.conns.push(LiveConn {
                config,
                filed: Arc::default(),
                client: None,
                thread: None,
                stop: Arc::default(),
                outgoing: None,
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

    fn answered(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.answers.get(ticket as usize)?.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

impl Connection for LiveNet {
    fn protocol(&self) -> &str {
        match self.conns[self.selected].config {
            LiveConfig::Mqtt(_) => "mqtt",
            LiveConfig::Http(_) => "http",
            LiveConfig::WebSocket(_) => "websocket",
        }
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
        if c.thread.as_ref().is_some_and(|t| !t.is_finished()) {
            return; // its thread reconnects on its own
        }
        let config = match &c.config {
            LiveConfig::WebSocket(w) => {
                lock(&c.filed).status = Some(Status::Connecting);
                let (tx, rx) = mpsc::channel();
                let (config, filed, stop) = (w.clone(), c.filed.clone(), c.stop.clone());
                c.outgoing = Some(tx);
                c.thread = Some(std::thread::spawn(move || run_ws(&config, &filed, &rx, &stop)));
                return;
            }
            LiveConfig::Mqtt(m) => m.clone(),
            LiveConfig::Http(h) => {
                // `doConnect`: a HEAD to the base URL, connected however it ends.
                lock(&c.filed).status = Some(Status::Connecting);
                let (filed, config) = (c.filed.clone(), h.config.clone());
                std::thread::spawn(move || {
                    let get = |k: &str| latch_value::object::get(&config, k).into_owned();
                    let timeout = match get("timeout") {
                        v if v.is_nullish() => Value::Num(10000.0),
                        v => v,
                    };
                    let head = Request {
                        url: to_js_string(&get("baseUrl")),
                        method: Value::Str("HEAD".into()),
                        headers: get("headers"),
                        body: None,
                        timeout,
                    };
                    if let Fetched::Failed(e) = send(&head) {
                        eprintln!("latch: [HTTP] HEAD check failed for {}, but proceeding: {e}", head.url);
                    }
                    lock(&filed).status = Some(Status::Connected);
                });
                return;
            }
        };
        let options = match config.options() {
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
            (c.filed.clone(), c.stop.clone(), Duration::from_millis(config.reconnect_delay_ms.max(100)));
        let thread_client = client.clone();
        c.client = Some(client);
        c.thread = Some(std::thread::spawn(move || run(thread_client, connection, filed, seq, stop, delay)));
    }

    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        matches!(self.conns[self.selected].config, LiveConfig::Mqtt(_)).then_some(self as &mut dyn Mqtt)
    }

    fn http(&mut self) -> Option<&mut dyn Http> {
        matches!(self.conns[self.selected].config, LiveConfig::Http(_)).then_some(self as &mut dyn Http)
    }

    fn socket(&mut self) -> Option<&mut dyn Socket> {
        matches!(self.conns[self.selected].config, LiveConfig::WebSocket(_)).then_some(self as &mut dyn Socket)
    }
}

impl Socket for LiveNet {
    fn listen(&mut self) -> Listener {
        Mqtt::listen(self)
    }

    /// Not connected, the adapter throws and the node logs it: nothing is sent.
    fn send(&mut self, data: &Value) {
        let c = self.conn();
        if lock(&c.filed).status == Some(Status::Connected)
            && let Some(tx) = &c.outgoing
        {
            let _ = tx.send(write_payload(data));
        }
    }
}

/// A WebSocket connection's thread: connects (10 s at most, as the adapter waits), files text
/// messages as the adapter reads them, writes what the nodes send, and after a drop tries again
/// as `scheduleReconnect` does (`reconnectDelay` × the attempt, at most × 5), or stays in error
/// without `autoReconnect`.
fn run_ws(config: &WsConfig, filed: &Mutex<Filed>, outgoing: &mpsc::Receiver<String>, stop: &AtomicBool) {
    use tungstenite::client::IntoClientRequest;
    use tungstenite::stream::MaybeTlsStream;
    let mut attempts: u64 = 0;
    let mut told_binary = false;
    while !stop.load(Ordering::Relaxed) {
        let opened = (|| -> Result<_, String> {
            if !config.url.starts_with("ws://") {
                return Err(format!("{}: only ws:// runs natively so far", config.url));
            }
            let mut request = config.url.as_str().into_client_request().map_err(|e| e.to_string())?;
            if !config.protocols.is_empty() {
                let value = config.protocols.join(", ").parse().map_err(|_| "bad subprotocols".to_owned())?;
                request.headers_mut().insert("Sec-WebSocket-Protocol", value);
            }
            let uri = request.uri();
            let addr = format!("{}:{}", uri.host().unwrap_or("localhost"), uri.port_u16().unwrap_or(80));
            let addrs = std::net::ToSocketAddrs::to_socket_addrs(&addr).map_err(|e| e.to_string())?;
            let tcp = addrs
                .into_iter()
                .find_map(|a| std::net::TcpStream::connect_timeout(&a, Duration::from_secs(10)).ok())
                .ok_or_else(|| format!("{addr}: can't connect"))?;
            tcp.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
            let (ws, _) = tungstenite::client(request, MaybeTlsStream::Plain(tcp)).map_err(|e| e.to_string())?;
            if let MaybeTlsStream::Plain(s) = ws.get_ref() {
                s.set_read_timeout(Some(Duration::from_millis(20))).map_err(|e| e.to_string())?;
            }
            Ok(ws)
        })();
        let mut ws = match opened {
            Ok(ws) => ws,
            Err(e) => {
                eprintln!("latch: websocket {}: {e}", config.id);
                lock(filed).status = Some(Status::Error);
                if !config.auto_reconnect {
                    return;
                }
                attempts += 1;
                lock(filed).status = Some(Status::Reconnecting);
                sleep_unless_stopped(Duration::from_millis(config.reconnect_delay_ms * attempts.min(5)), stop);
                continue;
            }
        };
        attempts = 0;
        // Whatever the nodes sent while it was down was refused then; none of it goes now.
        while outgoing.try_recv().is_ok() {}
        lock(filed).status = Some(Status::Connected);
        loop {
            if stop.load(Ordering::Relaxed) {
                let _ = ws.close(None);
                let _ = ws.flush();
                return;
            }
            while let Ok(text) = outgoing.try_recv() {
                let _ = ws.send(tungstenite::Message::text(text));
            }
            match ws.read() {
                Ok(tungstenite::Message::Text(t)) => {
                    let message = Message { topic: None, data: read_payload(t.as_bytes()) };
                    for kept in lock(filed).listening.values_mut() {
                        kept.push(message.clone());
                    }
                }
                Ok(tungstenite::Message::Binary(_)) => {
                    if !told_binary {
                        eprintln!(
                            "latch: websocket {}: binary messages (a Blob in the browser) are skipped",
                            config.id
                        );
                        told_binary = true;
                    }
                }
                Ok(_) => {}
                Err(tungstenite::Error::Io(e))
                    if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                Err(_) => break,
            }
        }
        if !config.auto_reconnect {
            lock(filed).status = Some(Status::Error);
            return;
        }
        attempts += 1;
        lock(filed).status = Some(Status::Reconnecting);
        sleep_unless_stopped(Duration::from_millis(config.reconnect_delay_ms * attempts.min(5)), stop);
    }
}

fn sleep_unless_stopped(total: Duration, stop: &AtomicBool) {
    let began = std::time::Instant::now();
    while began.elapsed() < total && !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(20));
    }
}

impl LiveNet {
    /// Send what `http_conn` built (or file what it threw) as request `ticket`'s answer.
    fn answer(&mut self, built: Result<Request, String>) -> Ticket {
        let slot = Arc::new(Mutex::new(None));
        self.answers.push(slot.clone());
        match built {
            Ok(request) => {
                std::thread::spawn(move || {
                    let answer = http_conn::reply(send(&request));
                    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(answer);
                });
            }
            Err(e) => *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(Err(e)),
        }
        (self.answers.len() - 1) as Ticket
    }

    /// The selected HTTP connection's config, and whether it is connected.
    fn http_config(&self) -> (Value, bool) {
        let c = &self.conns[self.selected];
        let LiveConfig::Http(h) = &c.config else { unreachable!("http() hands out HTTP connections only") };
        (h.config.clone(), c.status() == Status::Connected)
    }
}

impl Http for LiveNet {
    fn request(&mut self, method: &Value, path: &Value, headers: &Value, body: &Value) -> Ticket {
        let (config, connected) = self.http_config();
        self.answer(http_conn::request(&config, connected, method, path, headers, body))
    }

    fn execute_template(&mut self, template: &Value, params: &Value, opts: &Value) -> Ticket {
        let (config, connected) = self.http_config();
        self.answer(http_conn::execute_template(&config, connected, template, params, opts))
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
