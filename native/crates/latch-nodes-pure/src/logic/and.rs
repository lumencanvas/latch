//! `and`: src/renderer/registry/logic/and/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct And;

impl Node for And {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // ctx.bool: the string "false" / "0" from an `any` source is false.
        let a = ctx.bool("a", false);
        let b = ctx.bool("b", false);
        Ok(outputs([("result", Value::Num(if a && b { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<And>("and")];
