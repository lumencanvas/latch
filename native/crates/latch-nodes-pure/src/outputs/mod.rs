//! The output nodes: DMX Fixture; DMX Out, which drives a USB DMX interface through the host's
//! Web Serial ports ([`latch_core::net::Net::serial_port_open`]); and Save File, which writes a
//! picked file ([`latch_core::net::Net::file_write`]).

use latch_core::registry::Ported;

pub mod capture;
pub mod dmx;
pub mod dmx_fixture;
pub mod dmx_out;
pub mod file_save;
pub mod record_audio;
pub mod record_video;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] =
    &[dmx_fixture::NODES, dmx_out::NODES, file_save::NODES, record_audio::NODES, record_video::NODES];
