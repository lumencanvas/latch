//! `divide`: src/renderer/registry/math/divide/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Divide;

impl Node for Divide {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 1.0);
        // Finite-guard: a NaN operand (or ±Infinity) must not propagate a non-finite result.
        let r = if b != 0.0 { a / b } else { 0.0 };
        Ok(outputs([("result", Value::Num(if r.is_finite() { r } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Divide>("divide")];
