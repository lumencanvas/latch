//! `BleAdapter` (services/connections/adapters/BleAdapter.ts) on `BaseAdapter` and its
//! `ConnectionStateMachine`: one node's GATT link to one device, with the browser's events played
//! at the node's next frame.
//!
//! The TypeScript notifies status listeners synchronously as the machine moves; here each move is
//! queued in [`Adapter::changes`], which the node drains right after the call that caused it, in
//! the order the listener would have seen them.
//!
//! A reconnect is a timer (`setTimeout`); it fires at the start of the node's first frame at or
//! after its time, before the device's events of that frame, as the story runner's clock fires it
//! before the frame's events land. A reconnect that fails schedules the next from the frame's time.

use super::profiles::normalize_uuid;
use super::task::{Io, Tasks};
use indexmap::IndexMap;
use latch_core::net::{BleEvent, BleWrite, DomError, Net, Ticket};
use latch_value::number::{to_number, to_uint32};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// `BleAdapter.gattRefs`: how many adapters hold each device's shared GATT link.
pub type GattRefs = Arc<Mutex<HashMap<String, usize>>>;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Idle,
    Connecting,
    Connected,
    Disconnecting,
    Disconnected,
    Reconnecting,
    Error,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ev {
    Connect,
    Connected,
    Disconnect,
    Disconnected,
    Error,
    ReconnectScheduled,
    ReconnectStart,
    Reset,
}

/// The machine's transition table.
fn next(s: State, e: Ev) -> Option<State> {
    use {Ev as E, State as S};
    Some(match (s, e) {
        (S::Idle, E::Connect) => S::Connecting,
        (S::Connecting, E::Connected) => S::Connected,
        (S::Connecting, E::Error) | (S::Connected, E::Error) | (S::Disconnecting, E::Error) => S::Error,
        (S::Connecting, E::Disconnect) | (S::Connected, E::Disconnect) => S::Disconnecting,
        (S::Disconnecting, E::Disconnected) => S::Disconnected,
        (S::Disconnected, E::Connect) | (S::Error, E::Connect) => S::Connecting,
        (S::Disconnected, E::ReconnectScheduled) | (S::Error, E::ReconnectScheduled) => S::Reconnecting,
        (S::Disconnected, E::Reset) | (S::Reconnecting, E::Reset) | (S::Error, E::Reset) => S::Idle,
        (S::Reconnecting, E::ReconnectStart) => S::Connecting,
        (S::Reconnecting, E::Disconnect) | (S::Error, E::Disconnect) => S::Disconnected,
        _ => return None,
    })
}

fn state_name(s: State) -> &'static str {
    match s {
        State::Idle => "idle",
        State::Connecting => "connecting",
        State::Connected => "connected",
        State::Disconnecting => "disconnecting",
        State::Disconnected => "disconnected",
        State::Reconnecting => "reconnecting",
        State::Error => "error",
    }
}

/// `machineStateToStatus`.
fn status_of(s: State) -> &'static str {
    match s {
        State::Idle | State::Disconnected | State::Disconnecting => "disconnected",
        State::Connecting => "connecting",
        State::Connected => "connected",
        State::Reconnecting => "reconnecting",
        State::Error => "error",
    }
}

/// What a status listener is told: the status and the machine's error.
#[derive(Clone, Debug)]
pub struct Change {
    pub status: &'static str,
    pub error: Option<String>,
}

/// The adapter's config (`BleConnectionConfig`), as the node builds it.
pub struct Config {
    /// `serviceUUID`: as given (truthy: discovered on connect, only it).
    pub service_uuid: Value,
    pub auto_reconnect: bool,
    pub reconnect_delay: f64,
    /// 0: no limit.
    pub max_reconnect_attempts: u32,
}

/// `BleCharacteristicProperties`, in its key order.
pub const PROPERTIES: [&str; 7] =
    ["read", "write", "writeWithoutResponse", "notify", "indicate", "broadcast", "authenticatedSignedWrites"];

/// A discovered characteristic: its UUID and properties.
#[derive(Clone, Debug)]
pub struct CharInfo {
    pub uuid: String,
    pub properties: Vec<String>,
}

impl CharInfo {
    pub fn has(&self, p: &str) -> bool {
        self.properties.iter().any(|x| x == p)
    }

    /// The `properties` object.
    pub fn properties_value(&self) -> Value {
        let mut m = Map::new();
        for p in PROPERTIES {
            m.insert(p.into(), Value::Bool(self.has(p)));
        }
        Value::object(m)
    }
}

/// `BleServiceInfo`.
#[derive(Clone, Debug)]
pub struct ServiceInfo {
    pub uuid: String,
    pub characteristics: Vec<CharInfo>,
}

impl ServiceInfo {
    pub fn value(&self) -> Value {
        let mut m = Map::new();
        m.insert("uuid".into(), Value::Str(self.uuid.clone()));
        m.insert("isPrimary".into(), Value::Bool(true));
        let chars = self
            .characteristics
            .iter()
            .map(|c| {
                let mut o = Map::new();
                o.insert("uuid".into(), Value::Str(c.uuid.clone()));
                o.insert("properties".into(), c.properties_value());
                Value::object(o)
            })
            .collect();
        m.insert("characteristics".into(), Value::array(chars));
        Value::object(m)
    }
}

pub struct Adapter {
    config: Config,
    state: State,
    /// The machine's context.
    error: Option<String>,
    attempts: u32,
    disposed: bool,
    /// `_reconnectTimer`: when it fires.
    reconnect_at: Option<f64>,
    refs: GattRefs,
    device: Option<String>,
    /// The `gattserverdisconnected` listener.
    listener: Option<Ticket>,
    /// `this.server?.connected`: the link is up and held.
    link: bool,
    gatt_ref: Option<String>,
    /// `this.characteristics`: by the UUID asked for, with the service it was found in.
    characteristics: IndexMap<String, (String, CharInfo)>,
    /// `this.services`: the UUIDs of those discovered.
    services: Vec<String>,
    /// `notificationHandlers`: by the UUID subscribed with, the format its handler parses with.
    handlers: IndexMap<String, String>,
    /// Status moves not yet told to the node.
    pub changes: Vec<Change>,
    /// Notifications that reached the node's callback (the handler's own parse passed): the UUID
    /// it subscribed with, and the bytes.
    pub notes: Vec<(String, Vec<u8>)>,
}

/// `parseValue(value, format)` throws only on a value too short for the format.
fn fits(format: &str, len: usize) -> bool {
    len >= match format {
        "uint8" | "int8" => 1,
        "uint16" | "int16" => 2,
        "uint32" | "int32" | "float32" => 4,
        "float64" => 8,
        _ => 0,
    }
}

/// `encodeValue(data, format)`: bytes and strings as they are; anything else as a number
/// (`DataView` setters' conversions), one byte when the format is none of the numeric ones.
pub fn encode(data: &Value, format: &str) -> Vec<u8> {
    match data {
        Value::Bytes(b) => b.to_vec(),
        Value::Str(s) => s.as_bytes().to_vec(),
        other => {
            let n = to_number(other);
            let bits = to_uint32(n);
            match format {
                "uint16" | "int16" => (bits as u16).to_le_bytes().to_vec(),
                "uint32" | "int32" => bits.to_le_bytes().to_vec(),
                "float32" => (n as f32).to_le_bytes().to_vec(),
                "float64" => n.to_le_bytes().to_vec(),
                _ => vec![bits as u8],
            }
        }
    }
}

impl Adapter {
    pub fn new(config: Config, refs: GattRefs) -> Self {
        Adapter {
            config,
            state: State::Idle,
            error: None,
            attempts: 0,
            disposed: false,
            reconnect_at: None,
            refs,
            device: None,
            listener: None,
            link: false,
            gatt_ref: None,
            characteristics: IndexMap::new(),
            services: Vec::new(),
            handlers: IndexMap::new(),
            changes: Vec::new(),
            notes: Vec::new(),
        }
    }

    fn send(&mut self, e: Ev, error: Option<&str>) -> bool {
        let Some(s) = next(self.state, e) else { return false };
        self.state = s;
        match e {
            Ev::Error => self.error = error.map(str::to_owned),
            Ev::Connected | Ev::Reset => {
                self.error = None;
                self.attempts = 0;
            }
            Ev::ReconnectScheduled => self.attempts += 1,
            _ => {}
        }
        self.changes.push(Change { status: status_of(s), error: self.error.clone() });
        true
    }

    /// `adapter.status`.
    pub fn status(&self) -> &'static str {
        status_of(self.state)
    }

    pub fn can_connect(&self) -> bool {
        next(self.state, Ev::Connect).is_some()
    }

    /// `_disposed`.
    pub fn disposed(&self) -> bool {
        self.disposed
    }

    /// `getDeviceInfo()?.id`.
    pub fn device(&self) -> Option<&str> {
        self.device.as_deref()
    }

    /// `setDevice(device)` on a fresh adapter: listen for the link dropping.
    ///
    /// Every node here makes a new adapter for another device, so this only ever sets the first
    /// one or repeats it (a reconnect). A swap would also have to let the old link go and drop a
    /// live connection, as `setDevice` does.
    pub fn set_device(&mut self, net: &mut dyn Net, id: &str) {
        if self.device.as_deref() == Some(id) {
            return;
        }
        debug_assert!(self.device.is_none(), "an adapter is made per device");
        self.device = Some(id.to_owned());
        self.listener = Some(net.ble_listen(id));
    }

    /// `connect()` for an adapter that does its own connecting (a subclass's `doConnect`): the
    /// machine to `connecting`. The caller checked [`Adapter::can_connect`].
    pub fn start_connect(&mut self) {
        self.send(Ev::Connect, None);
    }

    /// The subclass's `doConnect` resolved: `connected`.
    pub fn connect_done(&mut self) {
        self.send(Ev::Connected, None);
    }

    /// The subclass's `doConnect` rejected: `error`.
    pub fn connect_failed(&mut self, error: &str) {
        self.send(Ev::Error, Some(error));
    }

    fn acquire_ref(&mut self, id: &str) {
        if self.gatt_ref.is_some() {
            return;
        }
        self.gatt_ref = Some(id.to_owned());
        *self.refs.lock().unwrap().entry(id.to_owned()).or_insert(0) += 1;
    }

    /// True when this was the last holder: the caller drops the link.
    fn release_ref(&mut self) -> bool {
        let Some(id) = self.gatt_ref.take() else { return false };
        let mut refs = self.refs.lock().unwrap();
        let n = refs.get(&id).copied().unwrap_or(1).saturating_sub(1);
        if n == 0 {
            refs.remove(&id);
            true
        } else {
            refs.insert(id, n);
            false
        }
    }

    fn schedule_reconnect(&mut self, now: f64) {
        if self.disposed || !self.config.auto_reconnect {
            return;
        }
        let max = self.config.max_reconnect_attempts;
        if max > 0 && self.attempts >= max {
            // From `error` this move doesn't exist: the machine stays where it is.
            self.send(Ev::Error, Some("Max reconnection attempts reached"));
            return;
        }
        if !self.send(Ev::ReconnectScheduled, None) {
            return;
        }
        let delay = self.config.reconnect_delay * f64::from(self.attempts.min(5));
        self.reconnect_at = Some(now + delay);
    }

    fn handle_unexpected_disconnect(&mut self, error: Option<&str>, now: f64) {
        if self.disposed {
            return;
        }
        let error = match error {
            None if self.state == State::Connected => Some("Connection lost"),
            e => e,
        };
        if self.state == State::Error {
            self.schedule_reconnect(now);
            return;
        }
        if let Some(e) = error {
            self.send(Ev::Error, Some(e));
        } else if next(self.state, Ev::Disconnected).is_some() {
            self.send(Ev::Disconnected, None);
        }
        self.schedule_reconnect(now);
    }

    /// `handleBleDisconnect`.
    fn handle_ble_disconnect(&mut self, now: f64) {
        self.link = false;
        if self.status() != "connected" {
            return;
        }
        self.characteristics.clear();
        self.services.clear();
        self.handlers.clear();
        self.handle_unexpected_disconnect(Some("BLE GATT server disconnected"), now);
    }

    /// The device's events since the node's last frame: notifications and the link dropping.
    pub fn events(&mut self, net: &mut dyn Net, now: f64) {
        let Some(l) = self.listener else { return };
        for e in net.ble_heard(l) {
            match e {
                BleEvent::Drop => self.handle_ble_disconnect(now),
                BleEvent::Notify { characteristic, bytes } => {
                    // The handler on that characteristic, if it still has one.
                    let key = self.handlers.iter().find_map(|(key, format)| {
                        let actual = self.characteristics.get(key).map(|(_, c)| c.uuid.as_str());
                        (actual == Some(characteristic.as_str())).then(|| (key.clone(), format.clone()))
                    });
                    if let Some((key, format)) = key {
                        if fits(&format, bytes.len()) {
                            self.notes.push((key, bytes));
                        }
                    }
                }
            }
        }
    }

    /// `dispose()`: the listener removed, the link let go (dropped by its last holder). Nothing
    /// is told to the node.
    pub fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.listener.take() {
            net.ble_unlisten(l);
        }
        let id = self.device.clone().unwrap_or_default();
        let subscribed: Vec<(String, String)> = self
            .characteristics
            .iter()
            .filter(|(key, _)| self.handlers.contains_key(*key))
            .map(|(_, (service, c))| (service.clone(), c.uuid.clone()))
            .collect();
        if self.release_ref() {
            if self.link {
                net.ble_disconnect(&id);
            }
        } else if self.link {
            // A sibling still holds the link: stop only this adapter's notifications.
            for (service, c) in subscribed {
                let _ = net.ble_notify(&id, &service, &c, false);
            }
        }
        self.handlers.clear();
        self.services.clear();
        self.link = false;
        self.characteristics.clear();
        // `super.dispose()`: the link already let go, its disconnect only moves the machine.
        self.disposed = true;
        self.reconnect_at = None;
        if matches!(self.state, State::Connected | State::Connecting) {
            // Its `doDisconnect` finds nothing left to stop or let go.
            self.send(Ev::Disconnect, None);
            self.send(Ev::Disconnected, None);
        }
        self.send(Ev::Reset, None);
        self.changes.clear();
        self.device = None;
    }
}

/// Reads, writes and notifications on one characteristic.
impl Adapter {
    /// `isConnected()`.
    pub fn is_connected(&self) -> bool {
        self.link
    }

    /// `getCharacteristicProperties(uuid)`: of one already found.
    pub fn properties(&self, uuid: &str) -> Option<Value> {
        self.characteristics.get(uuid).map(|(_, c)| c.properties_value())
    }

    /// `unsubscribeFromNotifications(uuid)`: the handler off, then notifications stopped.
    pub fn unsubscribe(&mut self, net: &mut dyn Net, uuid: &str) {
        let Some((service, c)) = self.characteristics.get(uuid).cloned() else { return };
        if self.handlers.shift_remove(uuid).is_none() {
            return;
        }
        let id = self.device.clone().unwrap_or_default();
        let _ = net.ble_notify(&id, &service, &c.uuid, false);
    }
}

/// An adapter its node and its chains share.
pub type Shared = Arc<Mutex<Adapter>>;

pub fn shared(a: Adapter) -> Shared {
    Arc::new(Mutex::new(a))
}

pub fn lock(a: &Shared) -> MutexGuard<'_, Adapter> {
    a.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The reconnect timer, if due: its callback starts a chain (the reconnect isn't awaited).
pub fn timers(a: &Shared, tasks: &mut Tasks, net: &mut dyn Net, now: f64) {
    let start = {
        let mut ad = lock(a);
        if ad.reconnect_at.is_some_and(|at| at <= now + 1e-6) {
            ad.reconnect_at = None;
            !ad.disposed && ad.send(Ev::ReconnectStart, None)
        } else {
            false
        }
    };
    if start {
        let a = a.clone();
        tasks.spawn(net, now, move |io| async move {
            if perform_connect(a.clone(), io.clone()).await.is_err() {
                let now = io.now();
                lock(&a).schedule_reconnect(now);
            }
        });
    }
}

/// `connect()`.
pub async fn connect(a: Shared, io: Io) -> Result<(), String> {
    {
        let mut ad = lock(&a);
        if ad.disposed {
            return Err("Adapter has been disposed".into());
        }
        if !ad.can_connect() {
            if ad.state == State::Connected {
                return Ok(());
            }
            return Err(format!("Cannot connect from state: {}", state_name(ad.state)));
        }
        ad.send(Ev::Connect, None);
    }
    perform_connect(a, io).await
}

/// `performConnect()`: the machine already `connecting`.
async fn perform_connect(a: Shared, io: Io) -> Result<(), String> {
    match do_connect(a.clone(), io).await {
        Ok(()) => {
            lock(&a).send(Ev::Connected, None);
            Ok(())
        }
        Err(msg) => {
            lock(&a).send(Ev::Error, Some(&msg));
            Err(msg)
        }
    }
}

/// `BleAdapter.doConnect` with the device set: the GATT link (and the one service asked for).
pub async fn do_connect(a: Shared, io: Io) -> Result<(), String> {
    // Every node here hands the adapter its device; with none, the TypeScript would open the
    // chooser.
    let Some(id) = lock(&a).device.clone() else { return Err("No device selected".into()) };
    let device = id.clone();
    io.gatt(move |net| net.ble_connect(&device)).await.map_err(|e| e.message)?;
    let disposed = {
        let mut ad = lock(&a);
        ad.link = true;
        ad.acquire_ref(&id);
        // Disposed while connecting: let the hold go, and the link with it if it was the last.
        ad.disposed.then(|| {
            let drop = ad.release_ref() && ad.link;
            ad.link = false;
            drop
        })
    };
    if let Some(drop) = disposed {
        if drop {
            io.net(move |net| net.ble_disconnect(&id)).await;
        }
        return Ok(());
    }
    let discover = lock(&a).config.service_uuid.truthy();
    if discover {
        discover_services(a, io).await?;
    }
    Ok(())
}

/// `discoverServices()` (and `getServices()`).
pub async fn discover_services(a: Shared, io: Io) -> Result<Vec<ServiceInfo>, String> {
    let (id, wanted) = {
        let ad = lock(&a);
        if !ad.link {
            return Err("Not connected".into());
        }
        (ad.device.clone().unwrap_or_default(), ad.config.service_uuid.clone())
    };
    let device = id.clone();
    let services = if wanted.truthy() {
        let name = match &wanted {
            Value::Str(s) => Value::Str(normalize_uuid(s)),
            other => other.clone(),
        };
        vec![io.gatt(move |net| net.ble_service(&device, &name)).await.map_err(|e: DomError| e.message)?]
    } else {
        io.gatt(move |net| net.ble_services(&device)).await.map_err(|e| e.message)?
    };
    let mut infos = Vec::new();
    for service in services {
        {
            let mut ad = lock(&a);
            if !ad.services.contains(&service) {
                ad.services.push(service.clone());
            }
        }
        // One whose characteristics can't be listed is left out.
        let (device, s) = (id.clone(), service.clone());
        let Ok(chars) = io.gatt(move |net| net.ble_characteristics(&device, &s)).await else { continue };
        let chars: Vec<CharInfo> = chars.into_iter().map(|(uuid, properties)| CharInfo { uuid, properties }).collect();
        {
            let mut ad = lock(&a);
            for c in &chars {
                ad.characteristics.insert(c.uuid.clone(), (service.clone(), c.clone()));
            }
        }
        infos.push(ServiceInfo { uuid: service, characteristics: chars });
    }
    Ok(infos)
}

/// `disconnect()`.
pub async fn disconnect(a: Shared, io: Io) {
    {
        let mut ad = lock(&a);
        ad.reconnect_at = None;
        if next(ad.state, Ev::Disconnect).is_none() && matches!(ad.state, State::Disconnected | State::Idle) {
            return;
        }
        ad.send(Ev::Disconnect, None);
    }
    do_disconnect(&a, &io).await;
    lock(&a).send(Ev::Disconnected, None);
}

/// `doDisconnect()`: each subscribed characteristic stopped in turn (while the map lasts), the
/// hold let go, the link dropped by its last holder.
async fn do_disconnect(a: &Shared, io: &Io) {
    let id = lock(a).device.clone().unwrap_or_default();
    let mut at = 0;
    loop {
        let stop = {
            let ad = lock(a);
            let Some((_, (service, c))) = ad.characteristics.get_index(at) else { break };
            let key = ad.characteristics.get_index(at).map(|(k, _)| k.clone()).unwrap_or_default();
            ad.handlers.contains_key(&key).then(|| (service.clone(), c.uuid.clone()))
        };
        at += 1;
        if let Some((service, c)) = stop {
            let device = id.clone();
            let _ = io.gatt(move |net| net.ble_notify(&device, &service, &c, false)).await;
        }
    }
    let (drop, listener) = {
        let mut ad = lock(a);
        ad.handlers.clear();
        ad.services.clear();
        ad.characteristics.clear();
        let drop = ad.release_ref() && ad.link;
        ad.link = false;
        (drop, ad.listener)
    };
    if drop {
        // `server.disconnect()`: the listener hears it at once (and, the machine having moved,
        // does nothing with it).
        io.net(move |net| {
            net.ble_disconnect(&id);
            if let Some(l) = listener {
                net.ble_heard(l);
            }
        })
        .await;
    }
}

/// The characteristic asked for: found already, else `getCharacteristic` on each service
/// discovered (one that hasn't it is skipped).
async fn find(a: &Shared, io: &Io, uuid: &str) -> Result<Option<(String, CharInfo)>, String> {
    let (id, services) = {
        let ad = lock(a);
        if let Some(found) = ad.characteristics.get(uuid) {
            return Ok(Some(found.clone()));
        }
        (ad.device.clone().unwrap_or_default(), ad.services.clone())
    };
    for service in services {
        let (device, s, name) = (id.clone(), service.clone(), Value::from(uuid));
        match io.gatt(move |net| net.ble_characteristic(&device, &s, &name)).await {
            Ok((actual, properties)) => {
                let found = (service, CharInfo { uuid: actual, properties });
                lock(a).characteristics.insert(uuid.to_owned(), found.clone());
                return Ok(Some(found));
            }
            Err(e) if e.name == "NotFoundError" => {}
            Err(e) => return Err(e.message),
        }
    }
    Ok(None)
}

async fn found(a: &Shared, io: &Io, uuid: &str) -> Result<(String, CharInfo), String> {
    find(a, io, uuid).await?.ok_or_else(|| format!("Characteristic {uuid} not found"))
}

/// `readCharacteristicRaw(uuid)`.
pub async fn read_raw(a: Shared, io: Io, uuid: String) -> Result<Vec<u8>, String> {
    let (service, c) = found(&a, &io, &uuid).await?;
    if !c.has("read") {
        return Err(format!("Characteristic {uuid} does not support read"));
    }
    let id = lock(&a).device.clone().unwrap_or_default();
    io.gatt(move |net| net.ble_read(&id, &service, &c.uuid)).await.map_err(|e| e.message)
}

/// `writeCharacteristic(uuid, data, format, withResponse)`: `writeValue` when a response is
/// wanted and the characteristic has one, else without a response if it can.
pub async fn write(
    a: Shared,
    io: Io,
    uuid: String,
    data: Value,
    format: String,
    with_response: bool,
) -> Result<(), String> {
    let (service, c) = found(&a, &io, &uuid).await?;
    let bytes = encode(&data, &format);
    let kind = if with_response && c.has("write") {
        BleWrite::Default
    } else if c.has("writeWithoutResponse") {
        BleWrite::WithoutResponse
    } else {
        return Err(format!("Characteristic {uuid} does not support write"));
    };
    let id = lock(&a).device.clone().unwrap_or_default();
    io.gatt(move |net| net.ble_write(&id, &service, &c.uuid, &bytes, kind)).await.map_err(|e| e.message)
}

/// `subscribeToNotifications(uuid, callback, format)`: the handler stays on even when starting
/// notifications fails.
pub async fn subscribe(a: Shared, io: Io, uuid: String, format: String) -> Result<(), String> {
    let (service, c) = found(&a, &io, &uuid).await?;
    if !c.has("notify") && !c.has("indicate") {
        return Err(format!("Characteristic {uuid} does not support notifications"));
    }
    let id = {
        let mut ad = lock(&a);
        ad.handlers.insert(uuid, format);
        ad.device.clone().unwrap_or_default()
    };
    io.gatt(move |net| net.ble_notify(&id, &service, &c.uuid, true)).await.map_err(|e| e.message)
}
