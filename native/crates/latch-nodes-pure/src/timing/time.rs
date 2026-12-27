//! `time`: `timeExecutor` in packages/engine-ts/src/executors/input.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Time;

impl Node for Time {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(outputs([
            ("time", Value::Num(ctx.total_time)),
            ("delta", Value::Num(ctx.delta_time)),
            ("frame", Value::Num(ctx.frame_count)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Time>("time")];
