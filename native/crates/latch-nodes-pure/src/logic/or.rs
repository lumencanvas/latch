//! `or`: src/renderer/registry/logic/or/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Or;

impl Node for Or {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.bool("a", false);
        let b = ctx.bool("b", false);
        Ok(outputs([("result", Value::Num(if a || b { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Or>("or")];
