//! Every native node: each node crate's, gathered here for a host (`latch-cli`) and for the
//! replay (this crate's tests: recorded frames, whole flows, the JavaScript semantics table).
//!
//! A node crate gives its nodes as `ported()`; adding a crate means adding it to [`ported`] (a
//! test checks no crate with executors is left out).

use latch_core::Node;
use latch_core::registry::Registry;

pub use latch_core::registry::{BusEnd, Parity, Ported};

/// Every ported node, crate by crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    latch_nodes_pure::ported()
        .chain(latch_net::ported())
        .chain(latch_code::ported())
        .chain(latch_gfx::ported())
        .chain(latch_html::ported())
        .chain(latch_intl::ported())
        .chain(latch_physics::ported())
}

pub fn find(id: &str) -> Option<&'static Ported> {
    ported().find(|p| p.id == id)
}

/// Add every native node to a host's registry.
pub fn register(r: &mut Registry) {
    r.add_ported(ported());
}

/// A registry of every native node.
pub fn registry() -> Registry {
    let mut r = Registry::new();
    register(&mut r);
    r
}

/// A new instance of a node type's native executor (an [`latch_core::registry::Executors`]).
pub fn create(id: &str) -> Option<Box<dyn Node>> {
    find(id).map(|p| (p.create)())
}
