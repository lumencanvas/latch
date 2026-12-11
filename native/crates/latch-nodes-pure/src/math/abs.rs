//! `abs`: src/renderer/registry/math/abs/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct Abs;

impl Node for Abs {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        Ok(outputs([("result", Value::Num(value.abs()))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Abs>("abs")];
