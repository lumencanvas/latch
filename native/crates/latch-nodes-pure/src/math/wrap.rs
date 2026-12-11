//! `wrap`: src/renderer/registry/math/wrap/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct Wrap;

impl Node for Wrap {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let min = ctx.num("min", 0.0);
        let max = ctx.num("max", 1.0);
        let range = max - min;
        if range == 0.0 {
            return Ok(outputs([("result", Value::Num(min))]));
        }
        // Proper wrap that handles negatives correctly.
        let result = ((value - min) % range + range) % range + min;
        Ok(outputs([("result", Value::Num(if result.is_finite() { result } else { min }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Wrap>("wrap")];
