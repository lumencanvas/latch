//! `remap`: src/renderer/registry/math/remap/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_pow, to_number};
use latch_value::{js_add, strict_eq};

#[derive(Default)]
pub struct Remap;

impl Node for Remap {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        // Raw controls (`as number`): JavaScript's arithmetic on whatever they hold.
        let in_min = ctx.control_or("inMin", Value::Num(0.0));
        let in_max = ctx.control_or("inMax", Value::Num(1.0));
        let out_min = ctx.control_or("outMin", Value::Num(0.0));
        let out_max = ctx.control_or("outMax", Value::Num(100.0));
        let clamp = ctx.control_or("clamp", Value::Bool(true)).truthy();
        let easing = ctx.control_or("easing", Value::from("linear"));

        let mut t = if !strict_eq(&in_max, &in_min) {
            (value - to_number(&in_min)) / (to_number(&in_max) - to_number(&in_min))
        } else {
            0.0
        };
        if clamp {
            t = js_max(0.0, js_min(1.0, t));
        }
        // The curves are defined on [0,1]; outside it (Clamp off) the mapping stays linear.
        if (0.0..=1.0).contains(&t) {
            if easing.is_str("ease-in") {
                t = t * t;
            } else if easing.is_str("ease-out") {
                t = 1.0 - (1.0 - t) * (1.0 - t);
            } else if easing.is_str("ease-in-out") {
                t = if t < 0.5 { 2.0 * t * t } else { 1.0 - js_pow(-2.0 * t + 2.0, 2.0) / 2.0 };
            }
        }
        let result = js_add(&Value::Num(t * (to_number(&out_max) - to_number(&out_min))), &out_min);
        let out = match result {
            Value::Num(n) if n.is_finite() => Value::Num(n),
            _ => out_min,
        };
        Ok(outputs([("result", out)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Remap>("remap")];
