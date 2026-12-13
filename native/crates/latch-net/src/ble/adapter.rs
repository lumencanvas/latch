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
use indexmap::IndexMap;
use latch_core::net::{BleEvent, BleWrite, DomError, Net, Ticket};
use latch_value::number::{to_number, to_uint32};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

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

    /// `connect()`.
    pub fn connect(&mut self, net: &mut dyn Net) -> Result<(), String> {
        if self.disposed {
            return Err("Adapter has been disposed".into());
        }
        if !self.can_connect() {
            if self.state == State::Connected {
                return Ok(());
            }
            return Err(format!("Cannot connect from state: {}", state_name(self.state)));
        }
        self.send(Ev::Connect, None);
        self.perform_connect(net)
    }

    fn perform_connect(&mut self, net: &mut dyn Net) -> Result<(), String> {
        match self.do_connect(net) {
            Ok(()) => {
                self.send(Ev::Connected, None);
                Ok(())
            }
            Err(msg) => {
                self.send(Ev::Error, Some(&msg));
                Err(msg)
            }
        }
    }

    /// `BleAdapter.doConnect` with the device set: the GATT link (and the one service asked for).
    pub fn do_connect(&mut self, net: &mut dyn Net) -> Result<(), String> {
        // Every node here hands the adapter its device; with none, the TypeScript would open the
        // chooser.
        let Some(id) = self.device.clone() else { return Err("No device selected".into()) };
        net.ble_connect(&id).wait(net).map_err(|e| e.message)?;
        self.link = true;
        self.acquire_ref(&id);
        if self.config.service_uuid.truthy() {
            self.discover_services(net)?;
        }
        Ok(())
    }

    /// `discoverServices()` (and `getServices()`).
    pub fn discover_services(&mut self, net: &mut dyn Net) -> Result<Vec<ServiceInfo>, String> {
        if !self.link {
            return Err("Not connected".into());
        }
        let id = self.device.clone().unwrap_or_default();
        let services = if self.config.service_uuid.truthy() {
            let name = match &self.config.service_uuid {
                Value::Str(s) => Value::Str(normalize_uuid(s)),
                other => other.clone(),
            };
            vec![net.ble_service(&id, &name).wait(net).map_err(|e: DomError| e.message)?]
        } else {
            net.ble_services(&id).wait(net).map_err(|e| e.message)?
        };
        let mut infos = Vec::new();
        for service in services {
            if !self.services.contains(&service) {
                self.services.push(service.clone());
            }
            // One whose characteristics can't be listed is left out.
            let Ok(chars) = net.ble_characteristics(&id, &service).wait(net) else { continue };
            let chars: Vec<CharInfo> =
                chars.into_iter().map(|(uuid, properties)| CharInfo { uuid, properties }).collect();
            for c in &chars {
                self.characteristics.insert(c.uuid.clone(), (service.clone(), c.clone()));
            }
            infos.push(ServiceInfo { uuid: service, characteristics: chars });
        }
        Ok(infos)
    }

    /// `disconnect()`.
    pub fn disconnect(&mut self, net: &mut dyn Net) {
        self.reconnect_at = None;
        if next(self.state, Ev::Disconnect).is_none() && matches!(self.state, State::Disconnected | State::Idle) {
            return;
        }
        self.send(Ev::Disconnect, None);
        self.do_disconnect(net);
        self.send(Ev::Disconnected, None);
    }

    fn do_disconnect(&mut self, net: &mut dyn Net) {
        let id = self.device.clone().unwrap_or_default();
        for (key, (service, c)) in &self.characteristics {
            if self.handlers.contains_key(key) {
                let _ = net.ble_notify(&id, service, &c.uuid, false);
            }
        }
        self.handlers.clear();
        self.services.clear();
        self.characteristics.clear();
        if self.release_ref() && self.link {
            self.drop_link(net);
        }
        self.link = false;
    }

    /// `server.disconnect()`: the listener hears it at once (and, the machine having moved, does
    /// nothing with it).
    fn drop_link(&mut self, net: &mut dyn Net) {
        if let Some(id) = self.device.clone() {
            net.ble_disconnect(&id);
        }
        self.link = false;
        if let Some(l) = self.listener {
            net.ble_heard(l);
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

    /// What happened since the node's last frame: the reconnect timer, if due, then the device's
    /// events.
    pub fn tick(&mut self, net: &mut dyn Net, now: f64) {
        if self.reconnect_at.is_some_and(|at| at <= now + 1e-6) {
            self.reconnect_at = None;
            if !self.disposed && self.send(Ev::ReconnectStart, None) && self.perform_connect(net).is_err() {
                self.schedule_reconnect(now);
            }
        }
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
            self.disconnect(net);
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

    /// The characteristic asked for: found already, else `getCharacteristic` on each service
    /// discovered (one that hasn't it is skipped).
    fn find(&mut self, net: &mut dyn Net, uuid: &str) -> Result<Option<(String, CharInfo)>, String> {
        if let Some(found) = self.characteristics.get(uuid) {
            return Ok(Some(found.clone()));
        }
        let id = self.device.clone().unwrap_or_default();
        for service in self.services.clone() {
            match net.ble_characteristic(&id, &service, &Value::from(uuid)).wait(net) {
                Ok((actual, properties)) => {
                    let found = (service, CharInfo { uuid: actual, properties });
                    self.characteristics.insert(uuid.to_owned(), found.clone());
                    return Ok(Some(found));
                }
                Err(e) if e.name == "NotFoundError" => {}
                Err(e) => return Err(e.message),
            }
        }
        Ok(None)
    }

    fn found(&mut self, net: &mut dyn Net, uuid: &str) -> Result<(String, CharInfo), String> {
        self.find(net, uuid)?.ok_or_else(|| format!("Characteristic {uuid} not found"))
    }

    /// `readCharacteristicRaw(uuid)`.
    pub fn read_raw(&mut self, net: &mut dyn Net, uuid: &str) -> Result<Vec<u8>, String> {
        let (service, c) = self.found(net, uuid)?;
        if !c.has("read") {
            return Err(format!("Characteristic {uuid} does not support read"));
        }
        let id = self.device.clone().unwrap_or_default();
        net.ble_read(&id, &service, &c.uuid).wait(net).map_err(|e| e.message)
    }

    /// `writeCharacteristic(uuid, data, format, withResponse)`: `writeValue` when a response is
    /// wanted and the characteristic has one, else without a response if it can.
    pub fn write(
        &mut self,
        net: &mut dyn Net,
        uuid: &str,
        data: &Value,
        format: &str,
        with_response: bool,
    ) -> Result<(), String> {
        let (service, c) = self.found(net, uuid)?;
        let bytes = encode(data, format);
        let kind = if with_response && c.has("write") {
            BleWrite::Default
        } else if c.has("writeWithoutResponse") {
            BleWrite::WithoutResponse
        } else {
            return Err(format!("Characteristic {uuid} does not support write"));
        };
        let id = self.device.clone().unwrap_or_default();
        net.ble_write(&id, &service, &c.uuid, &bytes, kind).wait(net).map_err(|e| e.message)
    }

    /// `subscribeToNotifications(uuid, callback, format)`: the handler stays on even when starting
    /// notifications fails.
    pub fn subscribe(&mut self, net: &mut dyn Net, uuid: &str, format: &str) -> Result<(), String> {
        let (service, c) = self.found(net, uuid)?;
        if !c.has("notify") && !c.has("indicate") {
            return Err(format!("Characteristic {uuid} does not support notifications"));
        }
        self.handlers.insert(uuid.to_owned(), format.to_owned());
        let id = self.device.clone().unwrap_or_default();
        net.ble_notify(&id, &service, &c.uuid, true).wait(net).map_err(|e| e.message)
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
