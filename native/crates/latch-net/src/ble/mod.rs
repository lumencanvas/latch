//! Web Bluetooth's nodes (registry/connectivity/ble*). Each Web Bluetooth promise the TypeScript
//! awaits is a [`latch_core::net::Net`] call returning how it settled; the device's events reach
//! a listener and are played at the node's next frame.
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
use latch_core::net::{BleDevice, DomError, Net};
use latch_core::shared::Shared;
use latch_value::{Map, Value};

pub const NODES: &[&[latch_core::registry::Ported]] =
    &[generic::NODES, scanner::NODES, device::NODES, characteristic::NODES, buzz::NODES, muse::NODES, printer::NODES];

/// A node's bound `deviceId` control as the TypeScript reads it: `(controls.get('deviceId') as
/// string) ?? ''`, not converted. Tested for truthiness (`0` and `false` bind nothing), compared
/// with `!==`, and looked up with [`Bluetooth::device_by_value`].
pub fn bound_id(ctx: &latch_core::Ctx<'_>) -> Value {
    match ctx.control("deviceId") {
        v if v.is_nullish() => Value::from(""),
        v => v.clone(),
    }
}

/// `BleAdapter`'s statics: the devices granted this session. A page's, so Stop keeps them.
#[derive(Default)]
pub struct Bluetooth {
    granted: IndexMap<String, BleDevice>,
    refs: adapter::GattRefs,
}

impl Shared for Bluetooth {}

impl Bluetooth {
    /// `BleAdapter.scanDevices(options)`: the chooser, a cancel being no device. A device chosen
    /// is granted for the session.
    pub fn scan(
        &mut self,
        net: &mut dyn Net,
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
        match net.ble_request(&Value::object(options)) {
            Ok(d) => {
                self.granted.insert(d.id.clone(), d.clone());
                Ok(Some(d))
            }
            Err(e) if e.name == "NotFoundError" => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// `BleAdapter.getDeviceById(id)`: granted this session, else among `getDevices()` (whose
    /// failure is no devices).
    pub fn device_by_id(&mut self, net: &mut dyn Net, id: &str) -> Option<BleDevice> {
        if id.is_empty() {
            return None;
        }
        if let Some(d) = self.granted.get(id) {
            return Some(d.clone());
        }
        let found = net.ble_get_devices().unwrap_or_default().into_iter().find(|d| d.id == id)?;
        self.granted.insert(id.to_owned(), found.clone());
        Some(found)
    }

    /// `getDeviceById(id)` for whatever a control holds: nothing for a falsy id; a string as
    /// [`Bluetooth::device_by_id`]; anything else asks `getDevices()` but never matches, the
    /// ids being strings compared with `===`.
    pub fn device_by_value(&mut self, net: &mut dyn Net, id: &Value) -> Option<BleDevice> {
        match id {
            _ if !id.truthy() => None,
            Value::Str(s) => self.device_by_id(net, s),
            _ => {
                let _ = net.ble_get_devices();
                None
            }
        }
    }

    /// `BleAdapter.gattRefs`, which every adapter shares.
    pub fn refs(&self) -> adapter::GattRefs {
        self.refs.clone()
    }

    /// What the page knows of a device a handle names.
    pub fn device(&self, id: &str) -> Option<&BleDevice> {
        self.granted.get(id)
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
