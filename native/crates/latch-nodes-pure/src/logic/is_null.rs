//! `is-null`: packages/engine-ts/src/executors/utility.ts (isNullExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct IsNull;

impl Node for IsNull {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let result = ctx.input("value").is_nullish();
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<IsNull>("is-null")];
