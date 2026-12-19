//! `max`: src/renderer/registry/math/max/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::js_max;

#[derive(Default)]
pub struct Max;

impl Node for Max {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 0.0);
        Ok(outputs([("result", Value::Num(js_max(a, b)))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Max>("max")];
