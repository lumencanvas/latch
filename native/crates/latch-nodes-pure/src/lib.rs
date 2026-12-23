//! Native executors for LATCH's pure nodes. Each module mirrors one `node.ts` under
//! `src/renderer/registry/<category>/<id>/` line for line; the replay vectors recorded from the
//! TypeScript tests (`latch-nodes`' tests) are what keep the two the same behaviour.
//!
//! Adding a node: write `<category>/<id_with_underscores>.rs`, ending in its `NODES` entry (as a
//! `node.ts` ends in `defineNode`), declare it in its category's `mod.rs` (`pub mod` and an entry
//! in `NODES`), run `LATCH_WRITE_PORTED=1 cargo test -p latch-nodes --test registry ported_json`
//! to list it in `native/ported.json` (so the TypeScript side records vectors for it), then record
//! and replay.
//!
//! A host adds these nodes to its [`latch_core::registry::Registry`] with [`register`].

use latch_core::Node;
use latch_core::registry::Registry;

pub mod ai;
pub mod audio;
pub mod bellows;
pub mod characters;
pub mod code;
pub mod curve;
pub mod data;
pub mod debug;
pub mod eeg;
pub mod ffmpeg;
pub mod file_access;
pub mod files;
pub mod inputs;
pub mod logic;
pub mod math;
pub mod messaging;
pub mod outputs;
pub mod string;
pub mod subflows;
pub mod sun;
pub mod timing;
pub mod visual;

pub use latch_core::registry::{BusEnd, Parity, Ported};

/// Every category's nodes, each declared in its own file.
const CATEGORIES: &[&[&[Ported]]] = &[
    ai::NODES,
    audio::NODES,
    characters::NODES,
    code::NODES,
    data::NODES,
    debug::NODES,
    ffmpeg::NODES,
    inputs::NODES,
    logic::NODES,
    math::NODES,
    messaging::NODES,
    outputs::NODES,
    string::NODES,
    subflows::NODES,
    timing::NODES,
    visual::NODES,
];

/// Every ported node, category by category.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    CATEGORIES.iter().flat_map(|c| c.iter()).flat_map(|f| f.iter())
}

pub fn find(id: &str) -> Option<&'static Ported> {
    ported().find(|p| p.id == id)
}

/// Add every node of this crate to a host's registry.
pub fn register(r: &mut Registry) {
    r.add_ported(ported());
}

/// A registry of this crate's nodes alone.
pub fn registry() -> Registry {
    let mut r = Registry::new();
    register(&mut r);
    r
}

/// A new instance of a node type's native executor (an [`latch_core::registry::Executors`]).
pub fn create(id: &str) -> Option<Box<dyn Node>> {
    find(id).map(|p| (p.create)())
}
