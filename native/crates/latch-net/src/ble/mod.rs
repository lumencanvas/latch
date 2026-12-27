//! Web Bluetooth's nodes (registry/connectivity/ble*). Each Web Bluetooth promise the TypeScript
//! awaits is a [`latch_core::net::Net`] call saying how it settled, or that it will ([`task`]: the
//! nodes' async functions, as chains); the device's events reach a listener and are played at the
//! node's next frame.
//!
//! A device travels down a wire as a handle, `handle:ble-device#<id>` (the recorder writes the
//! browser's `BluetoothDevice` as `{"$handle":"ble-device"}`); what the page knows of it (its name)
//! is in [`Bluetooth`].

mod adapter;
mod buzz;
mod characteristic;
mod device;
mod dsp;
mod generic;
// A live host's side: the runtime's bookkeeping, and names resolved as `BluetoothUUID` does.
#[cfg(any(test, feature = "ble"))]
pub(crate) mod host;
mod muse;
pub mod printer;
mod profiles;
mod scanner;
mod task;
#[cfg(any(test, feature = "ble"))]
pub(crate) mod uuid;

use indexmap::IndexMap;
use latch_core::net::{BleDevice, DomError};
use latch_core::shared::Shared;
use latch_value::{Map, Value};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use task::Io;

pub const NODES: &[&[latch_core::registry::Ported]] =
    &[generic::NODES, scanner::NODES, device::NODES, characteristic::NODES, buzz::NODES, muse::NODES, printer::NODES];

/// A node's bound `deviceId` control as the TypeScript reads it: `(controls.get('deviceId') as
/// string) ?? ''`, not converted. Tested for truthiness (`0` and `false` bind nothing), compared
/// with `!==`, and looked up with [`Devices::find`].
pub fn bound_id(ctx: &latch_core::Ctx<'_>) -> Value {
    match ctx.control("deviceId") {
        v if v.is_nullish() => Value::from(""),
        v => v.clone(),
    }
}

/// `BleAdapter.grantedDevices`: by id.
type Granted = Arc<Mutex<IndexMap<String, BleDevice>>>;

/// `BleAdapter`'s statics: the devices granted this session. A page's, so Stop keeps them.
#[derive(Default)]
pub struct Bluetooth {
    granted: Granted,
    refs: adapter::GattRefs,
}

impl Shared for Bluetooth {}

impl Bluetooth {
    /// `BleAdapter.gattRefs`, which every adapter shares.
    pub fn refs(&self) -> adapter::GattRefs {
        self.refs.clone()
    }

    /// The granted devices, for a chain to find or add one.
    pub fn devices(&self) -> Devices {
        Devices(self.granted.clone())
    }
}

/// The devices granted this session, as a node's chain ([`task`]) looks one up or asks for one.
#[derive(Clone)]
pub struct Devices(Granted);

impl Devices {
    fn granted(&self) -> MutexGuard<'_, IndexMap<String, BleDevice>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `BleAdapter.scanDevices(options)`: the chooser, a cancel being no device. A device chosen
    /// is granted for the session.
    pub async fn scan(
        self,
        io: Io,
        filters: Vec<Value>,
        optional: Vec<Value>,
        accept_all: bool,
    ) -> Result<Option<BleDevice>, DomError> {
        let mut options = Map::new();
        if accept_all || filters.is_empty() {
            options.insert("acceptAllDevices".into(), Value::Bool(true));
        } else {
            options.insert("filters".into(), Value::array(filters));
        }
        options.insert("optionalServices".into(), Value::array(optional));
        match io.gatt(move |net| net.ble_request(&Value::object(options))).await {
            Ok(d) => {
                self.granted().insert(d.id.clone(), d.clone());
                Ok(Some(d))
            }
            Err(e) if e.name == "NotFoundError" => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// `BleAdapter.getDeviceById(id)`, for whatever a control holds: granted this session, else
    /// among `getDevices()` (whose failure is no devices). Nothing for a falsy id; one that isn't a
    /// string asks but never matches, the ids being strings compared with `===`.
    pub async fn find(self, io: Io, id: Value) -> Option<BleDevice> {
        if !id.truthy() {
            return None;
        }
        let name = match id {
            Value::Str(s) => Some(s),
            _ => None,
        };
        if let Some(n) = name.clone()
            && let Some(granted) = io.net(move |net| net.ble_granted(&n)).await
        {
            return io.gatt(|_| granted).await.unwrap_or_default().pop();
        }
        if let Some(d) = name.as_ref().and_then(|n| self.granted().get(n).cloned()) {
            return Some(d);
        }
        let known = io.gatt(|net| net.ble_get_devices()).await.unwrap_or_default();
        let found = known.into_iter().find(|d| Some(&d.id) == name.as_ref())?;
        self.granted().insert(found.id.clone(), found.clone());
        Some(found)
    }
}

/// A device as a value on a wire.
pub fn device_handle(d: &BleDevice) -> Value {
    Value::Opaque(format!("handle:ble-device#{}", d.id))
}

/// The id of the device a value is the handle of.
pub fn device_of(v: &Value) -> Option<&str> {
    match v {
        Value::Opaque(s) => s.strip_prefix("handle:ble-device#"),
        _ => None,
    }
}
