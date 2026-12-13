//! The live host's Bluetooth LE, on `btleplug`: what [`crate::live::LiveNet`] answers for the
//! `ble_*` calls of [`latch_core::net::Net`].
//!
//! The browser asks the user to pick a device. A native run is given one (`latch run --ble
//! <name|id|address>`): the host scans from the start, and the chooser picks that device once the
//! scan has seen it, if the node's filters would have let Chrome's chooser show it. It also counts
//! as granted on an earlier visit (`getDevices()` lists it once seen), so a node bound to its id
//! finds it. Ids are btleplug's (CoreBluetooth's UUID for the device, BlueZ's address), not the
//! browser's: the host prints the device's id when it first sees it, to put in a flow.
//!
//! Every GATT operation answers [`Reply::Later`]: a task on the runtime does it and files the
//! answer ([`Filed`]) for the node's next frame, or for a frame held waiting on it, as the
//! browser's promise settles a task later. Services are discovered with the connect. A link that
//! drops fails the operations in flight on it, and its listeners hear it once.
//!
//! Known differences from Chrome:
//! - `requestDevice` needs no user gesture: `--ble` is the user's pick. The chooser holds the
//!   frame until the device is seen (up to 10 s), as an open chooser does, both nodes that ask
//!   awaiting it.
//! - Services and characteristics come in UUID order (btleplug keeps a sorted set), not the
//!   device's.
//! - Access isn't limited to the services a request named (Chrome's SecurityError for others;
//!   the recordings' fake doesn't model it either).
//! - A filter's `manufacturerData` and `serviceData` aren't checked.
//! - A GATT operation's own failure is Chrome's "GATT operation failed for unknown reason."; the
//!   host prints btleplug's reason.

use crate::ble::host::Filed;
use crate::ble::uuid::{self, Kind};
use btleplug::api::{
    Central, CentralEvent, CharPropFlags, Characteristic, Manager as _, Peripheral as _, ScanFilter, WriteType,
};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures::StreamExt;
use latch_core::net::{BleDevice, BleEvent, BleValue, BleWrite, DomError, Reply, Ticket};
use latch_value::Value;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// How long the chooser waits for the named device to be seen before it's cancelled.
const CHOOSER_WAIT: Duration = Duration::from_secs(10);

/// A device the scan has seen.
#[derive(Clone)]
struct Seen {
    peripheral: Peripheral,
    name: Option<String>,
    /// The services it advertises.
    services: Vec<String>,
}

#[derive(Default)]
struct Devices {
    seen: HashMap<String, Seen>,
    /// The id of the device `--ble` names, once seen.
    pick: Option<String>,
    /// Devices whose notifications a task is reading.
    pumping: HashSet<String>,
}

fn lock(d: &Mutex<Devices>) -> MutexGuard<'_, Devices> {
    d.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The radio, once started.
struct Run {
    rt: tokio::runtime::Runtime,
    devices: Arc<Mutex<Devices>>,
}

/// See the module's doc.
#[derive(Default)]
pub struct LiveBle {
    /// What `--ble` named; `None`: the chooser is cancelled, and the radio never started.
    want: Option<String>,
    run: Option<Run>,
    filed: Arc<Filed>,
}

/// What an operation's task works with.
struct On {
    p: Peripheral,
    id: String,
    filed: Arc<Filed>,
    devices: Arc<Mutex<Devices>>,
}

impl LiveBle {
    /// The host for a run given `want` (`--ble`): with one, the radio starts and scans at once. A
    /// radio that can't start is reported, and the chooser finds no adapter.
    pub fn new(want: Option<String>) -> LiveBle {
        let filed = Arc::<Filed>::default();
        let run = want.as_ref().and_then(|w| match start(w, &filed) {
            Ok(run) => Some(run),
            Err(e) => {
                eprintln!("latch: Bluetooth: {e}");
                None
            }
        });
        LiveBle { want, run, filed }
    }

    /// `navigator.bluetooth.requestDevice(options)`: the `--ble` device once seen (waiting for
    /// the scan, as a chooser stays open), if the filters show it.
    pub fn request(&mut self, options: &Value) -> Result<BleDevice, DomError> {
        let filters = items(field(options, "filters"));
        // The browser checks the options' UUIDs before showing the chooser.
        for f in &filters {
            for s in items(field(f, "services")) {
                uuid::resolve(Kind::Service, &s)?;
            }
        }
        for s in items(field(options, "optionalServices")) {
            uuid::resolve(Kind::Service, &s)?;
        }
        let cancelled = DomError::new("NotFoundError", "User cancelled the requestDevice() chooser.");
        let (Some(want), Some(run)) = (&self.want, &self.run) else {
            return Err(match self.want {
                Some(_) => DomError::new("NotFoundError", "Bluetooth adapter not available."),
                None => cancelled,
            });
        };
        let until = Instant::now() + CHOOSER_WAIT;
        let (id, seen) = loop {
            if let Some(found) = picked(&run.devices) {
                break found;
            }
            if Instant::now() >= until {
                eprintln!(
                    "latch: Bluetooth: no '{want}' seen in {} s: the chooser is cancelled",
                    CHOOSER_WAIT.as_secs()
                );
                return Err(cancelled);
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        let all = matches!(field(options, "acceptAllDevices"), Value::Bool(true));
        if !all && !filters.iter().any(|f| shows(f, seen.name.as_deref(), &seen.services)) {
            eprintln!("latch: Bluetooth: the node's filters don't show '{want}' ({id}): the chooser is cancelled");
            return Err(cancelled);
        }
        Ok(BleDevice { id, name: seen.name })
    }

    /// `navigator.bluetooth.getDevices()`: the `--ble` device, once seen.
    pub fn get_devices(&mut self) -> Vec<BleDevice> {
        let Some(run) = &self.run else { return Vec::new() };
        picked(&run.devices).map(|(id, s)| BleDevice { id, name: s.name }).into_iter().collect()
    }

    pub fn device_name(&self, device: &str) -> Option<String> {
        let run = self.run.as_ref()?;
        lock(&run.devices).seen.get(device).and_then(|s| s.name.clone())
    }

    /// An operation on `device` done by a task on the runtime, its answer filed when it lands.
    fn later<T, F>(&self, device: &str, on_drop: Option<DomError>, op: impl FnOnce(On) -> F) -> Reply<T>
    where
        F: Future<Output = Result<BleValue, DomError>> + Send + 'static,
    {
        let Some(run) = &self.run else {
            return Reply::err(DomError::new("NetworkError", "Bluetooth adapter not available."));
        };
        let ticket = self.filed.ask(device, on_drop);
        let peripheral = lock(&run.devices).seen.get(device).map(|s| s.peripheral.clone());
        match peripheral {
            None => {
                self.filed.land(ticket, Err(DomError::new("NetworkError", "Bluetooth Device is no longer in range.")))
            }
            Some(p) => {
                let on = On { p, id: device.to_owned(), filed: self.filed.clone(), devices: run.devices.clone() };
                let filed = self.filed.clone();
                let task = op(on);
                run.rt.spawn(async move {
                    let answer = task.await;
                    filed.land(ticket, answer);
                });
            }
        }
        Reply::Later(ticket)
    }

    /// `device.gatt.connect()`: the link, then its services discovered.
    pub fn connect(&mut self, device: &str) -> Reply<()> {
        self.later(device, None, |on| async move {
            let failed = |e| {
                report("connect", &on.id, e, DomError::new("NetworkError", "Connection failed for unknown reason."))
            };
            if !on.p.is_connected().await.unwrap_or(false) {
                on.p.connect().await.map_err(failed)?;
            }
            on.p.discover_services().await.map_err(failed)?;
            on.filed.link_up(&on.id);
            pump(&on);
            Ok(BleValue::Done)
        })
    }

    /// `device.gatt.disconnect()`: its listeners hear it now, as `gattserverdisconnected` fires;
    /// the radio lets go after.
    pub fn disconnect(&mut self, device: &str) {
        self.filed.link_down(device);
        let Some(run) = &self.run else { return };
        if let Some(s) = lock(&run.devices).seen.get(device) {
            let p = s.peripheral.clone();
            run.rt.spawn(async move {
                let _ = p.disconnect().await;
            });
        }
    }

    pub fn service(&mut self, device: &str, name: &Value) -> Reply<String> {
        let uuid = match uuid::resolve(Kind::Service, name) {
            Ok(u) => u,
            Err(e) => return Reply::err(e),
        };
        self.later(device, Some(not_connected("retrieve services")), |on| async move {
            up(&on, "retrieve services")?;
            primary(&on.p).into_iter().find(|s| *s == uuid).map(BleValue::Service).ok_or_else(|| {
                DomError::new("NotFoundError", &format!("No Services matching UUID {uuid} found in Device."))
            })
        })
    }

    pub fn services(&mut self, device: &str) -> Reply<Vec<String>> {
        self.later(device, Some(not_connected("retrieve services")), |on| async move {
            up(&on, "retrieve services")?;
            let all = primary(&on.p);
            if all.is_empty() {
                return Err(DomError::new("NotFoundError", "No Services found in device."));
            }
            Ok(BleValue::Services(all))
        })
    }

    pub fn characteristics(&mut self, device: &str, service: &str) -> Reply<Vec<(String, Vec<String>)>> {
        let service = service.to_owned();
        self.later(device, Some(not_connected("retrieve characteristics")), |on| async move {
            up(&on, "retrieve characteristics")?;
            let all = characteristics_of(&on.p, &service)?;
            if all.is_empty() {
                return Err(DomError::new("NotFoundError", &format!("No Characteristics found in service {service}.")));
            }
            Ok(BleValue::Characteristics(all.iter().map(|c| (c.uuid.to_string(), properties(c.properties))).collect()))
        })
    }

    pub fn characteristic(&mut self, device: &str, service: &str, name: &Value) -> Reply<(String, Vec<String>)> {
        let uuid = match uuid::resolve(Kind::Characteristic, name) {
            Ok(u) => u,
            Err(e) => return Reply::err(e),
        };
        let service = service.to_owned();
        self.later(device, Some(not_connected("retrieve characteristics")), |on| async move {
            up(&on, "retrieve characteristics")?;
            characteristics_of(&on.p, &service)?
                .into_iter()
                .find(|c| c.uuid.to_string() == uuid)
                .map(|c| BleValue::Characteristic(uuid.clone(), properties(c.properties)))
                .ok_or_else(|| {
                    DomError::new(
                        "NotFoundError",
                        &format!("No Characteristics matching UUID {uuid} found in Service with UUID {service}."),
                    )
                })
        })
    }

    /// `startNotifications()` (`on`) or `stopNotifications()`.
    pub fn notify(&mut self, device: &str, service: &str, characteristic: &str, on: bool) -> Reply<()> {
        let (service, characteristic) = (service.to_owned(), characteristic.to_owned());
        self.later(device, Some(not_connected("perform GATT operations")), move |o| async move {
            let c = gatt(&o, &service, &characteristic)?;
            if on && !c.properties.intersects(CharPropFlags::NOTIFY | CharPropFlags::INDICATE) {
                return Err(not_permitted());
            }
            let done = if on { o.p.subscribe(&c).await } else { o.p.unsubscribe(&c).await };
            done.map_err(|e| report("notifications", &o.id, e, gatt_failed()))?;
            Ok(BleValue::Done)
        })
    }

    pub fn write(
        &mut self,
        device: &str,
        service: &str,
        characteristic: &str,
        bytes: &[u8],
        kind: BleWrite,
    ) -> Reply<()> {
        let (service, characteristic, bytes) = (service.to_owned(), characteristic.to_owned(), bytes.to_vec());
        self.later(device, Some(not_connected("perform GATT operations")), move |o| async move {
            let c = gatt(&o, &service, &characteristic)?;
            let (with, without) = (
                c.properties.contains(CharPropFlags::WRITE),
                c.properties.contains(CharPropFlags::WRITE_WITHOUT_RESPONSE),
            );
            // writeValue takes whichever write the characteristic has; the others need theirs.
            let how = match kind {
                BleWrite::WithResponse if with => WriteType::WithResponse,
                BleWrite::WithoutResponse if without => WriteType::WithoutResponse,
                BleWrite::Default if with => WriteType::WithResponse,
                BleWrite::Default if without => WriteType::WithoutResponse,
                _ => return Err(not_permitted()),
            };
            o.p.write(&c, &bytes, how).await.map_err(|e| report("write", &o.id, e, gatt_failed()))?;
            Ok(BleValue::Done)
        })
    }

    pub fn read(&mut self, device: &str, service: &str, characteristic: &str) -> Reply<Vec<u8>> {
        let (service, characteristic) = (service.to_owned(), characteristic.to_owned());
        self.later(device, Some(not_connected("perform GATT operations")), move |o| async move {
            let c = gatt(&o, &service, &characteristic)?;
            if !c.properties.contains(CharPropFlags::READ) {
                return Err(not_permitted());
            }
            o.p.read(&c).await.map(BleValue::Bytes).map_err(|e| report("read", &o.id, e, gatt_failed()))
        })
    }

    pub fn listen(&mut self, device: &str) -> Ticket {
        self.filed.listen(device)
    }

    pub fn heard(&mut self, listener: Ticket) -> Vec<BleEvent> {
        self.filed.heard(listener)
    }

    pub fn unlisten(&mut self, listener: Ticket) {
        self.filed.unlisten(listener);
    }

    pub fn answer(&mut self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        self.filed.answer(ticket)
    }

    pub fn wait(&mut self, tickets: &[Ticket]) -> Option<(Ticket, Result<BleValue, DomError>)> {
        self.filed.wait(tickets)
    }
}

impl Drop for LiveBle {
    /// The run is over: every link up is let go, as closing the page lets go of its links.
    fn drop(&mut self) {
        let Some(run) = self.run.take() else { return };
        let up: Vec<Peripheral> = lock(&run.devices)
            .seen
            .iter()
            .filter(|(id, _)| self.filed.is_up(id))
            .map(|(_, s)| s.peripheral.clone())
            .collect();
        run.rt.block_on(async {
            for p in up {
                let _ = tokio::time::timeout(Duration::from_secs(1), p.disconnect()).await;
            }
        });
        run.rt.shutdown_timeout(Duration::from_millis(500));
    }
}

/// The radio: the first adapter, scanning, and a task hearing what it sees and what drops.
fn start(want: &str, filed: &Arc<Filed>) -> Result<Run, String> {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("latch-ble")
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let central: Adapter = rt.block_on(async {
        let manager = Manager::new().await.map_err(|e| e.to_string())?;
        let adapters = manager.adapters().await.map_err(|e| e.to_string())?;
        adapters.into_iter().next().ok_or_else(|| "no Bluetooth adapter".to_owned())
    })?;
    let events = rt.block_on(central.events()).map_err(|e| e.to_string())?;
    rt.block_on(central.start_scan(ScanFilter::default())).map_err(|e| e.to_string())?;
    let devices = Arc::<Mutex<Devices>>::default();
    let (d, f, want) = (devices.clone(), filed.clone(), want.to_owned());
    rt.spawn(async move {
        let mut events = events;
        while let Some(e) = events.next().await {
            match e {
                CentralEvent::DeviceDiscovered(id) | CentralEvent::DeviceUpdated(id) => {
                    let Ok(p) = central.peripheral(&id).await else { continue };
                    let props = p.properties().await.ok().flatten();
                    let name = props.as_ref().and_then(|p| p.local_name.clone());
                    let services =
                        props.map(|p| p.services.iter().map(|u| u.to_string()).collect()).unwrap_or_default();
                    let (id, address) = (id.to_string(), p.address().to_string());
                    let mut d = lock(&d);
                    if d.pick.is_none() && names(&want, &id, &address, name.as_deref()) {
                        eprintln!("latch: Bluetooth: found '{}', id {id}", name.as_deref().unwrap_or(&want));
                        d.pick = Some(id.clone());
                    }
                    d.seen.insert(id, Seen { peripheral: p, name, services });
                }
                CentralEvent::DeviceDisconnected(id) => f.link_down(&id.to_string()),
                _ => {}
            }
        }
    });
    Ok(Run { rt, devices })
}

/// Whether `--ble`'s `want` names this device: its id or address (any case), or its name.
fn names(want: &str, id: &str, address: &str, name: Option<&str>) -> bool {
    want.eq_ignore_ascii_case(id) || want.eq_ignore_ascii_case(address) || name == Some(want)
}

fn picked(devices: &Mutex<Devices>) -> Option<(String, Seen)> {
    let d = lock(devices);
    let id = d.pick.clone()?;
    d.seen.get(&id).map(|s| (id, s.clone()))
}

/// Whether one of `requestDevice`'s filters lets the chooser show the device: each of its parts
/// that's given matches.
fn shows(filter: &Value, name: Option<&str>, services: &[String]) -> bool {
    let text = |key| match field(filter, key) {
        Value::Str(s) => Some(s),
        _ => None,
    };
    if text("name").is_some_and(|n| name != Some(n.as_str())) {
        return false;
    }
    if text("namePrefix").is_some_and(|p| !name.is_some_and(|n| n.starts_with(p.as_str()))) {
        return false;
    }
    items(field(filter, "services"))
        .iter()
        .all(|s| uuid::resolve(Kind::Service, s).is_ok_and(|u| services.contains(&u)))
}

/// A field of an options object (undefined when absent).
fn field(v: &Value, key: &str) -> Value {
    match v {
        Value::Object(m) => m.get(key).cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    }
}

fn items(v: Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a.to_vec(),
        _ => Vec::new(),
    }
}

/// Start reading a connected device's notifications into its listeners, unless a task already
/// is (one reads them across reconnects for as long as btleplug's stream lasts).
fn pump(on: &On) {
    if !lock(&on.devices).pumping.insert(on.id.clone()) {
        return;
    }
    let (p, id, filed, devices) = (on.p.clone(), on.id.clone(), on.filed.clone(), on.devices.clone());
    tokio::spawn(async move {
        if let Ok(mut notes) = p.notifications().await {
            while let Some(n) = notes.next().await {
                filed.notify(&id, &n.uuid.to_string(), &n.value);
            }
        }
        lock(&devices).pumping.remove(&id);
    });
}

/// The primary services discovered, by UUID.
fn primary(p: &Peripheral) -> Vec<String> {
    p.services().into_iter().filter(|s| s.primary).map(|s| s.uuid.to_string()).collect()
}

fn characteristics_of(p: &Peripheral, service: &str) -> Result<Vec<Characteristic>, DomError> {
    p.services()
        .into_iter()
        .find(|s| s.primary && s.uuid.to_string() == service)
        .map(|s| s.characteristics.into_iter().collect())
        .ok_or_else(|| DomError::new("NotFoundError", &format!("No Services matching UUID {service} found in Device.")))
}

/// The characteristic a GATT operation works on, its link up.
fn gatt(on: &On, service: &str, characteristic: &str) -> Result<Characteristic, DomError> {
    up(on, "perform GATT operations")?;
    characteristics_of(&on.p, service)?
        .into_iter()
        .find(|c| c.uuid.to_string() == characteristic)
        .ok_or_else(gatt_failed)
}

fn up(on: &On, what: &str) -> Result<(), DomError> {
    if on.filed.is_up(&on.id) { Ok(()) } else { Err(not_connected(what)) }
}

/// A characteristic's properties as `BluetoothCharacteristicProperties` names them.
fn properties(f: CharPropFlags) -> Vec<String> {
    [
        (CharPropFlags::BROADCAST, "broadcast"),
        (CharPropFlags::READ, "read"),
        (CharPropFlags::WRITE_WITHOUT_RESPONSE, "writeWithoutResponse"),
        (CharPropFlags::WRITE, "write"),
        (CharPropFlags::NOTIFY, "notify"),
        (CharPropFlags::INDICATE, "indicate"),
        (CharPropFlags::AUTHENTICATED_SIGNED_WRITES, "authenticatedSignedWrites"),
    ]
    .into_iter()
    .filter(|(flag, _)| f.contains(*flag))
    .map(|(_, name)| name.to_owned())
    .collect()
}

// Chrome's messages (third_party/blink/renderer/modules/bluetooth/bluetooth_error.cc).

fn not_connected(what: &str) -> DomError {
    DomError::new(
        "NetworkError",
        &format!("GATT Server is disconnected. Cannot {what}. (Re)connect first with `device.gatt.connect`."),
    )
}

fn not_permitted() -> DomError {
    DomError::new("NotSupportedError", "GATT operation not permitted.")
}

fn gatt_failed() -> DomError {
    DomError::new("NotSupportedError", "GATT operation failed for unknown reason.")
}

/// `as_dom` for the page; btleplug's reason for whoever runs the host.
fn report(what: &str, id: &str, e: btleplug::Error, as_dom: DomError) -> DomError {
    eprintln!("latch: Bluetooth: {what} on {id}: {e}");
    as_dom
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_names_the_device() {
        assert!(names("Buzz", "4F1C-ID", "00:00:00:00:00:00", Some("Buzz")));
        assert!(names("4f1c-id", "4F1C-ID", "00:00:00:00:00:00", None), "an id, any case");
        assert!(names("aa:bb:cc:dd:ee:ff", "x", "AA:BB:CC:DD:EE:FF", None), "an address, any case");
        assert!(!names("buzz", "x", "y", Some("Buzz")), "a name exactly");
    }

    #[test]
    fn filters_show_what_chromes_chooser_shows() {
        let filter =
            |pairs: Vec<(&str, Value)>| Value::object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect());
        let nus = "6e400001-b5a3-f393-e0a9-e50e24dcca9e".to_owned();
        let ads = [nus.clone(), uuid::canonical(0x180f)];
        assert!(shows(&filter(vec![]), None, &[]), "an empty filter: anything");
        assert!(shows(&filter(vec![("namePrefix", "Buzz".into())]), Some("Buzz-12"), &ads));
        assert!(!shows(&filter(vec![("namePrefix", "Buzz".into())]), None, &ads));
        assert!(!shows(&filter(vec![("name", "Buzz".into())]), Some("Buzz-12"), &ads));
        let services = Value::array(vec![Value::from(nus.as_str()), Value::from("battery_service")]);
        assert!(shows(&filter(vec![("services", services), ("name", "Buzz".into())]), Some("Buzz"), &ads));
        let services = Value::array(vec![Value::from("heart_rate")]);
        assert!(
            !shows(&filter(vec![("services", services)]), Some("Buzz"), &ads),
            "every service it names, advertised"
        );
    }

    #[test]
    fn property_names() {
        assert_eq!(properties(CharPropFlags::READ | CharPropFlags::NOTIFY), ["read", "notify"]);
        assert_eq!(
            properties(CharPropFlags::WRITE | CharPropFlags::WRITE_WITHOUT_RESPONSE),
            ["writeWithoutResponse", "write"]
        );
    }
}
