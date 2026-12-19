//! `smoothstep`: src/renderer/registry/math/smoothstep/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

#[derive(Default)]
pub struct Smoothstep;

impl Node for Smoothstep {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let edge0 = ctx.num("edge0", 0.0);
        let edge1 = ctx.num("edge1", 1.0);
        // Degenerate edge0 === edge1: a hard step at the shared edge.
        let denom = edge1 - edge0;
        let mut t = if denom != 0.0 {
            (value - edge0) / denom
        } else if value < edge0 {
            0.0
        } else {
            1.0
        };
        t = js_max(0.0, js_min(1.0, t));
        let result = t * t * (3.0 - 2.0 * t);
        Ok(outputs([("result", Value::Num(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Smoothstep>("smoothstep")];
