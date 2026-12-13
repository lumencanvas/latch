//! The standard profiles LATCH knows by name: src/renderer/services/ble/BleProfileRegistry.ts.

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
}
