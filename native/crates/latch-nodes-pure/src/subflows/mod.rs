//! The subflow nodes: src/renderer/registry/subflows/. `latch_core::expand` replaces a Subflow
//! node with its subflow's nodes before the engine runs, so these executors only pass values
//! across the boundary, gather a Replicator's lists, and report what couldn't be expanded. One file per
//! node, as each has its own `node.ts`.

use latch_core::Ctx;
use latch_value::Value;

pub mod copy_index;
pub mod replicator;
pub mod subflow;
pub mod subflow_input;
pub mod subflow_output;

pub use copy_index::CopyIndex;
pub use replicator::Replicator;
pub use subflow::Subflow;
pub use subflow_input::{SubflowInput, subflow_default};
pub use subflow_output::SubflowOutput;

/// Why the expansion left this node to run as itself, if it did (`_expandError`).
fn expand_error(ctx: &Ctx<'_>) -> Option<String> {
    match ctx.control("_expandError") {
        Value::Str(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}
