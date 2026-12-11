//! `to-number`: src/renderer/registry/data/to-number/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_trim, to_number};

#[derive(Default)]
pub struct ToNumber;

impl Node for ToNumber {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let invalid = |ctx: &Ctx<'_>| {
            Ok(outputs([("result", ctx.control_or("default", Value::Num(0.0))), ("valid", Value::Num(0.0))]))
        };
        if value.is_nullish() {
            return invalid(ctx);
        }
        // A blank field isn't 0, and Infinity isn't usable downstream.
        let num = match value {
            Value::Str(s) if js_trim(s).is_empty() => f64::NAN,
            v => to_number(v),
        };
        if !num.is_finite() {
            return invalid(ctx);
        }
        Ok(outputs([("result", Value::Num(num)), ("valid", Value::Num(1.0))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ToNumber>("to-number")];
