//! `clamp`: src/renderer/registry/math/clamp/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

#[derive(Default)]
pub struct Clamp;

impl Node for Clamp {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("min", 0.0);
        let b = ctx.num("max", 1.0);
        // Normalise inverted bounds.
        let lo = js_min(a, b);
        let hi = js_max(a, b);
        // NaN input → the lower bound; ±Infinity still clamps against the finite bounds.
        let v = match ctx.input("value") {
            Value::Num(n) if !n.is_nan() => *n,
            _ => ctx.num("value", lo),
        };
        Ok(outputs([("result", Value::Num(js_min(hi, js_max(lo, v))))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Clamp>("clamp")];
