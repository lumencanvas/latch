//! `trig`: src/renderer/registry/math/trig/node.ts

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::math;
use std::f64::consts::PI;

#[derive(Default)]
pub struct Trig;

impl Node for Trig {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let f = ctx.control_or("function", Value::from("sin"));
        let use_degrees = ctx.control_or("degrees", Value::Bool(false)).truthy();
        let input = if use_degrees { (value * PI) / 180.0 } else { value };
        let to_deg = |r: f64| if use_degrees { (r * 180.0) / PI } else { r };
        let name = if let Value::Str(s) = &f { s.as_str() } else { "" };
        let result = match name {
            "cos" => math::cos(input),
            "tan" => math::tan(input),
            // asin/acos/atan take normalized values.
            "asin" => to_deg(math::asin(value)),
            "acos" => to_deg(math::acos(value)),
            "atan" => to_deg(math::atan(value)),
            "sinh" => math::sinh(input),
            "cosh" => math::cosh(input),
            "tanh" => math::tanh(input),
            _ => math::sin(input), // 'sin' and anything else
        };
        Ok(outputs([("result", Value::Num(if result.is_finite() { result } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Trig>("trig").parity(Parity::Ulps(4))];
