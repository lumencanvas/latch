use latch_core::registry::Ported;

pub mod counter;
pub mod template;
pub mod toggle;
pub mod value_delay;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[counter::NODES, template::NODES, toggle::NODES, value_delay::NODES];
