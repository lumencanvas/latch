//! The subflow nodes: src/renderer/registry/subflows/. `latch_core::expand` replaces a Subflow
//! node with its subflow's nodes before the engine runs, so these executors only pass values
//! across the boundary, gather a Replicator's lists, and report what couldn't be expanded. One file
//! per node, as each has its own `node.ts`.

use latch_core::Ctx;
use latch_value::Value;

use latch_core::registry::Ported;

pub mod copy_index;
pub mod replicator;
pub mod subflow;
pub mod subflow_input;
pub mod subflow_output;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] =
    &[copy_index::NODES, replicator::NODES, subflow::NODES, subflow_input::NODES, subflow_output::NODES];

/// Why the expansion left this node to run as itself, if it did (`_expandError`).
fn expand_error(ctx: &Ctx<'_>) -> Option<String> {
    match ctx.control("_expandError") {
        Value::Str(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}
