//! `step`: src/renderer/registry/math/step/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct Step;

impl Node for Step {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let edge = ctx.num("edge", 0.5);
        Ok(outputs([("result", Value::Num(if value < edge { 0.0 } else { 1.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Step>("step")];
