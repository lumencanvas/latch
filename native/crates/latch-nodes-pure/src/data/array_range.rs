//! `array-range`: src/renderer/registry/data/array-range/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, number_to_string, string_to_number, to_fixed};

const MAX_ELEMENTS: f64 = 10000.0;

/// `decimalsOf`: decimal places in a number's shortest form (0.25 → 2, 1e-7 → 7).
fn decimals_of(n: f64) -> f64 {
    if !n.is_finite() || n.fract() == 0.0 {
        return 0.0;
    }
    let s = number_to_string(n);
    let after_point = |m: &str| m.split_once('.').map_or(0, |(_, f)| f.len()) as f64;
    if let Some((mantissa, exp)) = s.split_once("e-") {
        return string_to_number(exp) + after_point(mantissa);
    }
    after_point(&s)
}

#[derive(Default)]
pub struct ArrayRange {
    cache: Option<(String, Vec<Value>)>,
}

impl Node for ArrayRange {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let start = ctx.num("start", 0.0);
        let end = ctx.num("end", 10.0);
        let raw_step = ctx.num("step", 1.0).abs();
        let step = if raw_step == 0.0 { 1.0 } else { raw_step };
        // A pure function of (start, end, step): kept until they change.
        let key = format!("{}|{}|{}", number_to_string(start), number_to_string(end), number_to_string(step));
        if let Some((k, v)) = &self.cache
            && *k == key
        {
            return Ok(outputs([("result", Value::array(v.clone()))]));
        }
        // Index-based (start + k·step), so steps of 0.1 don't drift.
        let dir = if end >= start { 1.0 } else { -1.0 };
        let count = js_min(MAX_ELEMENTS, js_max(0.0, ((end - start).abs() / step - 1e-9).ceil()));
        if count.is_nan() {
            return Err(NodeError::new("Invalid array length"));
        }
        let decimals = js_min(15.0, js_max(decimals_of(start), decimals_of(step))) as usize;
        let result: Vec<Value> = (0..count as usize)
            .map(|k| {
                let v = start + dir * k as f64 * step;
                Value::Num(if decimals > 0 { string_to_number(&to_fixed(v, decimals)) } else { v })
            })
            .collect();
        self.cache = Some((key, result.clone()));
        Ok(outputs([("result", Value::array(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayRange>("array-range")];
