//! `BluetoothUUID.getService` / `getCharacteristic`: a name as a page passes
//! it, to the UUID Chrome resolves it to. A live host resolves what nodes ask for with this;
//! `tests/helpers/fakeBluetooth.ts` (`resolveUuid`) does the same from the same table for the
//! recordings.

use latch_core::net::DomError;
use latch_value::Value;
use latch_value::number::{to_js_string, to_uint32};

/// What is being named.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Service,
    Characteristic,
}

impl Kind {
    fn word(self) -> &'static str {
        match self {
            Kind::Service => "Service",
            Kind::Characteristic => "Characteristic",
        }
    }

    fn section(self) -> &'static str {
        match self {
            Kind::Service => "[services]",
            Kind::Characteristic => "[characteristics]",
        }
    }

    /// Where Chrome's TypeError sends the reader for the names.
    fn url(self) -> &'static str {
        match self {
            Kind::Service => "https://www.bluetooth.com/specifications/gatt/services e.g. 'alert_notification'.",
            Kind::Characteristic => {
                "https://www.bluetooth.com/specifications/gatt/characteristics e.g. 'aerobic_heart_rate_lower_limit'."
            }
        }
    }
}

/// The names Chrome knows, by section (`name 0xALIAS` lines).
const NAMES: &str = include_str!("gatt_names.txt");

/// `BluetoothUUID.canonicalUUID(alias)`.
pub fn canonical(alias: u32) -> String {
    format!("{alias:08x}-0000-1000-8000-00805f9b34fb")
}

/// The UUID `name` resolves to, or the TypeError Chrome throws: a number as a 16-bit alias, a
/// lowercase 128-bit UUID as is, a standard name from the table.
pub fn resolve(kind: Kind, name: &Value) -> Result<String, DomError> {
    if let Value::Num(n) = name {
        return Ok(canonical(to_uint32(*n)));
    }
    let s = to_js_string(name);
    if is_uuid(&s) {
        return Ok(s);
    }
    if let Some(alias) = alias(kind, &s) {
        return Ok(canonical(alias));
    }
    Err(DomError::new(
        "TypeError",
        &format!(
            "Invalid {} name: '{s}'. It must be a valid UUID alias (e.g. 0x1234), UUID (lowercase hex characters e.g. '00001234-0000-1000-8000-00805f9b34fb'), or recognized standard name from {}",
            kind.word(),
            kind.url()
        ),
    ))
}

/// A lowercase 128-bit UUID, 8-4-4-4-12.
fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        })
}

/// A standard name's alias, from its kind's section of the table.
fn alias(kind: Kind, name: &str) -> Option<u32> {
    let mut here = false;
    for line in NAMES.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.starts_with('[') {
            here = t == kind.section();
            continue;
        }
        if here {
            let (n, a) = t.split_once(' ')?;
            if n == name {
                return u32::from_str_radix(a.trim_start_matches("0x"), 16).ok();
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_resolve_as_chrome_resolves_them() {
        let s = |v: Value| resolve(Kind::Service, &v);
        assert_eq!(s(Value::Num(0x180d as f64)).unwrap(), "0000180d-0000-1000-8000-00805f9b34fb");
        // A number is taken to 32 bits, as `>>> 0` takes it.
        assert_eq!(s(Value::Num(-1.0)).unwrap(), "ffffffff-0000-1000-8000-00805f9b34fb");
        assert_eq!(s(Value::from("heart_rate")).unwrap(), "0000180d-0000-1000-8000-00805f9b34fb");
        assert_eq!(s(Value::from("battery_service")).unwrap(), "0000180f-0000-1000-8000-00805f9b34fb");
        let nus = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
        assert_eq!(s(Value::from(nus)).unwrap(), nus);
        // Each kind its own names: a characteristic's isn't a service's.
        assert_eq!(
            resolve(Kind::Characteristic, &Value::from("heart_rate_measurement")).unwrap(),
            "00002a37-0000-1000-8000-00805f9b34fb"
        );
        let e = s(Value::from("heart_rate_measurement")).unwrap_err();
        assert_eq!(e.name, "TypeError");
        assert!(e.message.starts_with("Invalid Service name: 'heart_rate_measurement'. It must be"), "{}", e.message);
        // Uppercase, a 16-bit alias as a string: neither is a UUID nor a name.
        assert!(s(Value::from(nus.to_uppercase())).is_err());
        assert!(s(Value::from("0x180d")).is_err());
        let e = s(Value::Null).unwrap_err();
        assert!(e.message.starts_with("Invalid Service name: 'null'."), "{}", e.message);
    }
}
