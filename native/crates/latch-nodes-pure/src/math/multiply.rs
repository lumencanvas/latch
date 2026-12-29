//! `multiply`: src/renderer/registry/math/multiply/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Multiply;

impl Node for Multiply {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 1.0);
        let r = a * b;
        Ok(outputs([("result", Value::Num(if r.is_finite() { r } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Multiply>("multiply")];
