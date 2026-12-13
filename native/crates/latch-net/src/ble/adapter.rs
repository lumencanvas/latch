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
use latch_core::net::{BleEvent, DomError, Net, Ticket};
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
    /// `this.characteristics`: by UUID, with the service it was found in.
    characteristics: IndexMap<String, (String, CharInfo)>,
    /// Status moves not yet told to the node.
    pub changes: Vec<Change>,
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
            changes: Vec::new(),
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
    pub fn set_device(&mut self, net: &mut dyn Net, id: &str) {
        self.device = Some(id.to_owned());
        self.listener = Some(net.ble_listen(id));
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

    fn do_connect(&mut self, net: &mut dyn Net) -> Result<(), String> {
        // Every node here hands the adapter its device; with none, the TypeScript would open the
        // chooser.
        let Some(id) = self.device.clone() else { return Err("No device selected".into()) };
        net.ble_connect(&id).map_err(|e| e.message)?;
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
            vec![net.ble_service(&id, &name).map_err(|e: DomError| e.message)?]
        } else {
            net.ble_services(&id).map_err(|e| e.message)?
        };
        let mut infos = Vec::new();
        for service in services {
            // One whose characteristics can't be listed is left out.
            let Ok(chars) = net.ble_characteristics(&id, &service) else { continue };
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
            if let BleEvent::Drop = e {
                self.handle_ble_disconnect(now);
            }
        }
    }

    /// `dispose()`: the listener removed, the link let go (dropped by its last holder). Nothing
    /// is told to the node.
    pub fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.listener.take() {
            net.ble_unlisten(l);
        }
        if self.release_ref() && self.link {
            if let Some(id) = self.device.clone() {
                net.ble_disconnect(&id);
            }
        }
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
