//! Native executors for LATCH's visual nodes (docs/agents/plans/N4_GRAPHICS_2026-12.md), on the
//! host's shader renderer ([`latch_core::gfx::Gfx`]): first the nodes that render one effect preset.

pub mod fx;
pub mod glsl;
#[cfg(feature = "gpu")]
pub mod gpu;
pub mod nodes;
pub mod presets;

use latch_core::registry::{Ported, Registry};

pub const NODES: &[&[Ported]] = &[nodes::NODES];

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES.iter().flat_map(|f| f.iter())
}

/// Add every node of this crate to a host's registry.
pub fn register(r: &mut Registry) {
    r.add_ported(ported());
}
