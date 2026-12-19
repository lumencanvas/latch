//! `lerp`: src/renderer/registry/math/lerp/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Lerp;

impl Node for Lerp {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 1.0);
        let t = ctx.num("t", 0.5);
        let r = a + (b - a) * t;
        Ok(outputs([("result", Value::Num(if r.is_finite() { r } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Lerp>("lerp")];
