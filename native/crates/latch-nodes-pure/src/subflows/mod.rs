//! The subflow nodes: src/renderer/registry/subflows/. `latch_core::expand` replaces a Subflow
//! node with its subflow's nodes before the engine runs, so these executors only pass values
//! across the boundary, gather a Replicator's lists, and report what couldn't be expanded. One file
//! per node, as each has its own `node.ts`.

use latch_core::Ctx;
use latch_value::Value;

latch_core::node_files! {
    copy_index,
    replicator,
    subflow,
    subflow_input,
    subflow_output,
}

/// Why the expansion left this node to run as itself, if it did (`_expandError`).
fn expand_error(ctx: &Ctx<'_>) -> Option<String> {
    match ctx.control("_expandError") {
        Value::Str(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}
