//! The output nodes that need no device: DMX Fixture (DMX Out, which drives the interface, is a
//! serial node and comes with the host's DMX support).

use latch_core::registry::Ported;

pub mod dmx;
pub mod dmx_fixture;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[dmx_fixture::NODES];
