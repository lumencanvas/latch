//! `quantize`: src/renderer/registry/math/quantize/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_round, string_to_number, to_exponential, to_fixed};

#[derive(Default)]
pub struct Quantize;

impl Node for Quantize {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let step = ctx.num("step", 1.0).abs();
        let mode = ctx.control_or("mode", Value::from("round"));
        if step == 0.0 {
            return Ok(outputs([("result", Value::Num(value))]));
        }
        let snapped = snap(value / step, &mode) * step;
        // Round to the step's own decimal places to strip float dust (0.30000000000000004).
        let result = string_to_number(&to_fixed(snapped, step_decimals(step)));
        Ok(outputs([("result", Value::Num(result))]))
    }
}

fn snap(x: f64, mode: &Value) -> f64 {
    if mode.is_str("floor") {
        x.floor()
    } else if mode.is_str("ceil") {
        x.ceil()
    } else {
        js_round(x)
    }
}

/// Decimal places in `step` (0.25 → 2, 1e-7 → 7), capped at toFixed's useful range.
fn step_decimals(step: f64) -> usize {
    let e = to_exponential(step);
    let (mant, exp) = e.split_once('e').unwrap_or((&e, ""));
    let mant_decimals = mant.split_once('.').map_or(0, |(_, d)| d.len()) as f64;
    let d = mant_decimals - string_to_number(exp);
    // Math.min(Math.max(d, 0), 20); toFixed truncates a fraction of digits, and NaN reads as 0.
    let d = d.clamp(0.0, 20.0);
    if d.is_nan() { 0 } else { d as usize }
}

pub const NODES: &[Ported] = &[Ported::new::<Quantize>("quantize")];
