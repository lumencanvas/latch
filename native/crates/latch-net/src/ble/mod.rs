//! Web Bluetooth's nodes (registry/connectivity/ble*). Each Web Bluetooth promise the TypeScript
//! awaits is a [`latch_core::net::Net`] call returning how it settled; the device's events reach
//! a listener and are played at the node's next frame.

mod generic;

pub const NODES: &[&[latch_core::registry::Ported]] = &[generic::NODES];
