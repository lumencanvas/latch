//! Native executors for LATCH's network nodes. Each module mirrors one TypeScript executor file
//! line for line, as `latch-nodes-pure`'s do; what the network does reaches them through the
//! host's [`latch_core::net::Net`], so a replay can play recorded traffic and a live host real
//! connections.
//!
//! Adding a node: as in `latch-nodes-pure` (its crate docs), with the file declared below.

use latch_core::registry::{Ported, Registry};

#[cfg(not(target_arch = "wasm32"))]
mod aside;
pub mod avatar;
pub mod ble;
pub mod chat;
pub mod clasp;
pub mod conduyt;
pub mod cv;
pub mod data_url;
pub mod frames_to_video;
pub mod gamepad;
pub mod http;
pub mod http_conn;
pub mod live2d;
pub mod midi;
pub mod model;
pub mod mqtt;
pub mod osc;
pub mod serial;
pub mod splat;
pub mod stream_deck;
pub mod websocket;
pub mod zip;

/// The files a flow names and the pictures it loads, for a host (the `live` feature).
#[cfg(feature = "live")]
pub mod assets;
/// The display held awake, for a host (the `live` feature).
#[cfg(feature = "live")]
pub mod awake;
/// Real connections for a host (the `live` feature).
#[cfg(feature = "live")]
pub mod live;
#[cfg(feature = "audio")]
mod live_audio;
#[cfg(feature = "ble")]
mod live_ble;
#[cfg(feature = "camera")]
mod live_camera;
#[cfg(feature = "live")]
pub mod live_chat;
#[cfg(feature = "live")]
mod live_cv;
#[cfg(any(feature = "audio", feature = "camera"))]
mod live_devices;
#[cfg(any(feature = "camera", feature = "screen"))]
mod live_frames;
#[cfg(feature = "gamepad")]
mod live_gamepad;
#[cfg(feature = "live")]
pub mod live_geo;
#[cfg(feature = "hid")]
mod live_hid;
#[cfg(feature = "audio")]
mod live_microphones;
#[cfg(feature = "live")]
mod live_midi;
#[cfg(feature = "screen")]
mod live_screen;
#[cfg(feature = "live")]
mod live_serial;
#[cfg(feature = "speech")]
mod live_speech;
#[cfg(feature = "audio")]
mod live_voice;
#[cfg(feature = "audio")]
mod throws;

/// This crate's nodes, file by file (the directories of them apart).
pub const NODES: &[&[Ported]] = &[
    frames_to_video::NODES,
    gamepad::NODES,
    http::NODES,
    model::NODES,
    mqtt::NODES,
    osc::NODES,
    serial::NODES,
    splat::NODES,
    websocket::NODES,
];

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES
        .iter()
        .chain(avatar::NODES)
        .chain([live2d::NODES].iter())
        .chain(chat::NODES)
        .chain(clasp::NODES)
        .chain(midi::NODES)
        .chain(conduyt::NODES)
        .chain(ble::NODES)
        .flat_map(|f| f.iter())
}

/// Add every node of this crate to a host's registry.
pub fn register(r: &mut Registry) {
    r.add_ported(ported());
}
