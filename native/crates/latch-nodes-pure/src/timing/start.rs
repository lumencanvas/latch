//! `start`: `startExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Start {
    fired: bool,
}

impl Node for Start {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Once: on frame 0, or the first frame this node runs.
        if ctx.frame_count == 0.0 || !self.fired {
            self.fired = true;
            return Ok(outputs([("trigger", Value::Num(1.0))]));
        }
        Ok(Outputs::new())
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Start>("start")];
