//! `min`: src/renderer/registry/math/min/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::js_min;

#[derive(Default)]
pub struct Min;

impl Node for Min {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 0.0);
        Ok(outputs([("result", Value::Num(js_min(a, b)))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Min>("min")];
