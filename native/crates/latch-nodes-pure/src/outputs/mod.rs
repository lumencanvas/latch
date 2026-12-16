//! The output nodes: DMX Fixture, and DMX Out, which drives a USB DMX interface through the
//! host's Web Serial ports ([`latch_core::net::Net::serial_port_open`]).

use latch_core::registry::Ported;

pub mod dmx;
pub mod dmx_fixture;
pub mod dmx_out;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[dmx_fixture::NODES, dmx_out::NODES];
