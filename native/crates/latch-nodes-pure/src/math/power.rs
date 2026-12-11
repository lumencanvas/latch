//! `power`: src/renderer/registry/math/power/node.ts

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::math;
use latch_value::number::js_pow;

#[derive(Default)]
pub struct Power;

impl Node for Power {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let base = ctx.num("base", 0.0);
        let exponent = ctx.num("exponent", 2.0);
        let operation = ctx.control_or("operation", Value::from("Power"));
        let result = match &operation {
            Value::Str(s) if s == "Sqrt" => base.sqrt(),
            Value::Str(s) if s == "Cbrt" => math::cbrt(base),
            Value::Str(s) if s == "Log" => math::log(base) / math::log(exponent),
            Value::Str(s) if s == "Log10" => math::log10(base),
            Value::Str(s) if s == "Ln" => math::log(base),
            Value::Str(s) if s == "Exp" => math::exp(base),
            _ => js_pow(base, exponent), // 'Power' and anything else
        };
        // Guard NaN *and* ±Infinity (log(0) = -Infinity, pow(0, -1) = Infinity).
        Ok(outputs([("result", Value::Num(if result.is_finite() { result } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Power>("power").parity(Parity::Ulps(4))];
