//! The standard profiles LATCH knows by name: src/renderer/services/ble/BleProfileRegistry.ts.

use latch_value::jsstr::text_decode;
use latch_value::number::{number_to_string, to_fixed, to_js_string};
use latch_value::{Map, Value};

const SIG: &str = "-0000-1000-8000-00805f9b34fb";

/// (16-bit alias, name) of each service profile.
const SERVICES: &[(&str, &str)] = &[
    ("180d", "Heart Rate"),
    ("180f", "Battery"),
    ("180a", "Device Information"),
    ("181a", "Environmental Sensing"),
    ("1816", "Cycling Speed & Cadence"),
    ("1814", "Running Speed & Cadence"),
];

/// (16-bit alias, name) of each characteristic profile.
const CHARACTERISTICS: &[(&str, &str)] = &[
    ("2a37", "Heart Rate Measurement"),
    ("2a38", "Body Sensor Location"),
    ("2a19", "Battery Level"),
    ("2a29", "Manufacturer Name"),
    ("2a24", "Model Number"),
    ("2a25", "Serial Number"),
    ("2a26", "Firmware Revision"),
    ("2a27", "Hardware Revision"),
    ("2a28", "Software Revision"),
    ("2a6e", "Temperature"),
    ("2a6f", "Humidity"),
    ("2a6d", "Pressure"),
    ("2a5b", "CSC Measurement"),
    ("2a53", "RSC Measurement"),
];

/// The profile a UUID names: its full lowercase form, or (services, and characteristics in the
/// SIG base) its 16-bit alias.
fn lookup(table: &[(&'static str, &'static str)], uuid: &str) -> Option<&'static str> {
    let u = uuid.to_lowercase();
    table.iter().find(|(alias, _)| u == *alias || u == format!("0000{alias}{SIG}")).map(|&(_, name)| name)
}

/// `uuid.substring(0, 8)`.
fn head(uuid: &str) -> String {
    uuid.encode_utf16().take(8).map(|c| char::from_u32(u32::from(c)).unwrap_or('\u{fffd}')).collect()
}

/// `getServiceName(uuid)`.
pub fn service_name(uuid: &str) -> String {
    lookup(SERVICES, uuid).map_or_else(|| format!("Service {}", head(uuid)), str::to_owned)
}

/// `getCharacteristicName(uuid)`.
pub fn characteristic_name(uuid: &str) -> String {
    lookup(CHARACTERISTICS, uuid).map_or_else(|| format!("Characteristic {}", head(uuid)), str::to_owned)
}

/// `normalizeUuid(u)` (services/ble/defineDeviceProfile.ts) for a string.
pub fn normalize_uuid(u: &str) -> String {
    let mut s = latch_value::jsstr::trim_end(latch_value::jsstr::trim_start(u)).to_lowercase();
    if let Some(rest) = s.strip_prefix("0x") {
        s = rest.to_owned();
    }
    let hex = |s: &str| s.bytes().all(|b| b.is_ascii_hexdigit());
    if (1..=4).contains(&s.len()) && hex(&s) {
        return format!("0000{s:0>4}{SIG}");
    }
    if s.len() == 8 && hex(&s) {
        return format!("{s}{SIG}");
    }
    s
}

/// `DataView`'s RangeError for a read past the end.
pub const OUT_OF_BOUNDS: &str = "Offset is outside the bounds of the DataView";

/// A `DataView` over a value's bytes, little-endian reads, each checked as the browser checks.
struct View<'a>(&'a [u8]);

impl View<'_> {
    fn bytes<const N: usize>(&self, at: usize) -> Result<[u8; N], String> {
        self.0.get(at..at + N).and_then(|b| b.try_into().ok()).ok_or_else(|| OUT_OF_BOUNDS.to_owned())
    }
    fn u8(&self, at: usize) -> Result<f64, String> {
        Ok(f64::from(self.bytes::<1>(at)?[0]))
    }
    fn u16(&self, at: usize) -> Result<f64, String> {
        Ok(f64::from(u16::from_le_bytes(self.bytes(at)?)))
    }
    fn i16(&self, at: usize) -> Result<f64, String> {
        Ok(f64::from(i16::from_le_bytes(self.bytes(at)?)))
    }
    fn u32(&self, at: usize) -> Result<f64, String> {
        Ok(f64::from(u32::from_le_bytes(self.bytes(at)?)))
    }
}

/// `parseCharacteristicValue(uuid, value)`'s `value` and `formatted`; `Err` is what a parser
/// throws (a short value).
pub fn parse(uuid: &str, bytes: &[u8]) -> Result<(Value, String), String> {
    let v = View(bytes);
    let alias = lookup_alias(CHARACTERISTICS, uuid);
    let num = |x: f64| Value::Num(x);
    Ok(match alias {
        Some("2a37") => {
            let flags = v.u8(0)? as u8;
            let wide = flags & 0x01 != 0;
            let mut at = 1;
            let hr = if wide { v.u16(at)? } else { v.u8(at)? };
            at += if wide { 2 } else { 1 };
            if flags & 0x08 != 0 {
                v.u16(at)?;
                at += 2;
            }
            if flags & 0x10 != 0 {
                while at < bytes.len() {
                    v.u16(at)?;
                    at += 2;
                }
            }
            (num(hr), format!("{} BPM", number_to_string(hr)))
        }
        Some("2a38") => {
            const PLACES: [&str; 7] = ["Other", "Chest", "Wrist", "Finger", "Hand", "Ear Lobe", "Foot"];
            let loc = v.u8(0)?;
            (num(loc), PLACES.get(loc as usize).copied().unwrap_or("Unknown").to_owned())
        }
        Some("2a19") => {
            let level = v.u8(0)?;
            (num(level), format!("{}%", number_to_string(level)))
        }
        Some("2a6e") => {
            let t = v.i16(0)? / 100.0;
            (num(t), format!("{}°C", to_fixed(t, 1)))
        }
        Some("2a6f") => {
            let h = v.u16(0)? / 100.0;
            (num(h), format!("{}%", to_fixed(h, 1)))
        }
        Some("2a6d") => {
            let p = v.u32(0)? / 1000.0;
            (num(p), format!("{} hPa", to_fixed(p, 1)))
        }
        Some("2a5b") => {
            let flags = v.u8(0)? as u8;
            let mut at = 1;
            let (mut wheel, mut crank) = (Value::Undefined, Value::Undefined);
            if flags & 0x01 != 0 {
                wheel = num(v.u32(at)?);
                v.u16(at + 4)?;
                at += 6;
            }
            if flags & 0x02 != 0 {
                crank = num(v.u16(at)?);
                v.u16(at + 2)?;
            }
            // `${x || 0}`
            let shown = |x: &Value| if x.truthy() { to_js_string(x) } else { "0".into() };
            let formatted = format!("Wheel: {}, Crank: {}", shown(&wheel), shown(&crank));
            let mut m = Map::new();
            m.insert("wheelRevolutions".into(), wheel);
            m.insert("crankRevolutions".into(), crank);
            (Value::object(m), formatted)
        }
        Some("2a53") => {
            let flags = v.u8(0)? as u8;
            let speed = v.u16(1)? / 256.0;
            v.u8(3)?;
            let mut at = 4;
            if flags & 0x01 != 0 {
                v.u16(at)?;
                at += 2;
            }
            if flags & 0x02 != 0 {
                v.u32(at)?;
            }
            (num(speed), format!("{} km/h", to_fixed(speed * 3.6, 1)))
        }
        // The Device Information strings: `dataFormat: 'utf8'`, no parser.
        Some(_) => {
            let text = text_decode(bytes);
            (Value::Str(text.clone()), text)
        }
        None => (Value::bytes(bytes.to_vec()), bytes.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ")),
    })
}

/// The alias of the profile a UUID names (as [`lookup`] finds it).
fn lookup_alias(table: &[(&'static str, &'static str)], uuid: &str) -> Option<&'static str> {
    let u = uuid.to_lowercase();
    table.iter().find(|(alias, _)| u == *alias || u == format!("0000{alias}{SIG}")).map(|&(alias, _)| alias)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_aliases() {
        assert_eq!(service_name("0000180D-0000-1000-8000-00805f9b34fb"), "Heart Rate");
        assert_eq!(service_name("180d"), "Heart Rate");
        assert_eq!(service_name("6e400001-b5a3-f393-e0a9-e50e24dcca9e"), "Service 6e400001");
        assert_eq!(characteristic_name("00002a19-0000-1000-8000-00805f9b34fb"), "Battery Level");
        assert_eq!(characteristic_name("2a19"), "Battery Level");
        assert_eq!(normalize_uuid(" 0x180D "), "0000180d-0000-1000-8000-00805f9b34fb");
        assert_eq!(normalize_uuid("a"), "0000000a-0000-1000-8000-00805f9b34fb");
        assert_eq!(normalize_uuid("6E400001"), "6e400001-0000-1000-8000-00805f9b34fb");
        assert_eq!(normalize_uuid("0x"), "");
    }

    #[test]
    fn parsers() {
        let hr = "00002a37-0000-1000-8000-00805f9b34fb";
        assert_eq!(parse(hr, &[0x00, 72]).unwrap().1, "72 BPM");
        assert_eq!(parse(hr, &[0x01, 5]).unwrap_err(), OUT_OF_BOUNDS);
        // An RR list with an odd byte left over reads past the end.
        assert_eq!(parse(hr, &[0x10, 60, 1, 2, 3]).unwrap_err(), OUT_OF_BOUNDS);
        assert_eq!(parse("2a38", &[7]).unwrap().1, "Unknown");
        assert_eq!(parse("2a6e", &[0xf3, 0xfd]).unwrap().1, "-5.3°C");
        assert_eq!(parse("2a5b", &[0x02, 51, 0, 0, 5]).unwrap().1, "Wheel: 0, Crank: 51");
        assert_eq!(parse("2a5b", &[0x02, 51, 0, 0]).unwrap_err(), OUT_OF_BOUNDS);
        assert_eq!(parse("2a29", &[0xef, 0xbb, 0xbf, 0x4e]).unwrap().1, "N");
        assert_eq!(parse("1234", &[1, 0xab]).unwrap().1, "01 ab");
        assert_eq!(parse("1234", &[]).unwrap().1, "");
    }
}
