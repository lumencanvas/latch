//! `modulo`: src/renderer/registry/math/modulo/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Modulo;

impl Node for Modulo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let divisor = ctx.num("divisor", 1.0);
        let mode = ctx.control_or("mode", Value::from("Standard"));
        if divisor == 0.0 {
            return Ok(outputs([("result", Value::Num(0.0)), ("quotient", Value::Num(0.0))]));
        }
        let (result, quotient) = if mode.is_str("Positive") {
            // Euclidean modulo: always in [0, |divisor|).
            let m = divisor.abs();
            let result = ((value % m) + m) % m;
            (result, (value - result) / divisor)
        } else if mode.is_str("Floor") {
            // Floor division remainder (Python-style): takes the divisor's sign.
            let quotient = (value / divisor).floor();
            let mut result = value - divisor * quotient;
            // Float rounding can land exactly on the divisor (-1e-17 mod 1 → 1); that's 0.
            if result.abs() >= divisor.abs() {
                result = 0.0;
            }
            (result, quotient)
        } else {
            (value % divisor, (value / divisor).trunc())
        };
        Ok(outputs([
            ("result", Value::Num(if result.is_finite() { result } else { 0.0 })),
            ("quotient", Value::Num(if quotient.is_finite() { quotient } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Modulo>("modulo")];
