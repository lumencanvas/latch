//! `coalesce`: packages/engine-ts/src/executors/utility.ts (coalesceExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Coalesce;

impl Node for Coalesce {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // The first value that isn't null or undefined.
        for id in ["a", "b", "c", "d"] {
            let v = ctx.input(id);
            if !v.is_nullish() {
                return Ok(outputs([("result", v.clone())]));
            }
        }
        Ok(outputs([("result", Value::Null)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Coalesce>("coalesce")];
