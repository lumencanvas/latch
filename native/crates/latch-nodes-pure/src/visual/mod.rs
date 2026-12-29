//! The visual nodes that never touch the GPU: plain colour values, and the texture preview.

use latch_core::registry::Ported;

pub mod color;
pub mod color_ramp;
pub mod texture_display;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[color::NODES, color_ramp::NODES, texture_display::NODES];
