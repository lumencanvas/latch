//! `map-range`: src/renderer/registry/math/map-range/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::to_number;
use latch_value::{Value, js_add, strict_eq};

#[derive(Default)]
pub struct MapRange;

impl Node for MapRange {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        // `(ctx.controls.get(id) as number) ?? d`: raw controls, so a string control takes part in
        // JavaScript's `-` and `+` as it would in the browser (`+ outMin` concatenates).
        let in_min = ctx.control_or("inMin", Value::Num(0.0));
        let in_max = ctx.control_or("inMax", Value::Num(1.0));
        let out_min = ctx.control_or("outMin", Value::Num(0.0));
        let out_max = ctx.control_or("outMax", Value::Num(100.0));

        let normalized = if !strict_eq(&in_max, &in_min) {
            (value - to_number(&in_min)) / (to_number(&in_max) - to_number(&in_min))
        } else {
            0.0
        };
        let result = js_add(&Value::Num(normalized * (to_number(&out_max) - to_number(&out_min))), &out_min);

        let out = match result {
            Value::Num(n) if n.is_finite() => Value::Num(n),
            _ => out_min,
        };
        Ok(outputs([("result", out)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MapRange>("map-range")];
