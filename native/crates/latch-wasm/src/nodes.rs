//! Which nodes run in Rust in the browser: those whose executor needs no host service (a browser
//! has its services on the TypeScript side: WebGL, Web Audio, MediaPipe, devices). The app runs
//! every other type itself, as a foreign node.
//!
//! Whole categories of `latch-nodes-pure` whose nodes compute from their inputs, controls, clock
//! and trigger edges alone, less the few that reach a host. Send and Receive are the message
//! bus's only users, so they move together. The whole-flow recordings run through the browser's
//! engine check the list (docs/agents/plans/BROWSER_CORE_2026-12-24.md §3).

use latch_core::registry::{Ported, Registry};
use latch_nodes_pure as pure;

const CATEGORIES: &[&[&[Ported]]] = &[
    pure::math::NODES,
    pure::logic::NODES,
    pure::string::NODES,
    pure::timing::NODES,
    pure::messaging::NODES,
    pure::subflows::NODES,
    pure::code::NODES,
    pure::data::NODES,
    pure::inputs::NODES,
];

/// In those categories but on the host: Store (the browser's IndexedDB), and the inputs that read
/// the page (pointer, keys, motion, position, files, XR).
const ON_THE_HOST: &[&str] = &["store", "pointer", "key-input", "device-motion", "location", "file-open", "xr-input"];

pub fn native() -> impl Iterator<Item = &'static Ported> {
    CATEGORIES.iter().flat_map(|c| c.iter()).flat_map(|f| f.iter()).filter(|p| !ON_THE_HOST.contains(&p.id))
}

pub fn registry() -> Registry {
    let mut r = Registry::new();
    r.add_ported(native());
    r
}
