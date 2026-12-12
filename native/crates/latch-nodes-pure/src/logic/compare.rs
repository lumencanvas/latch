//! `compare`: src/renderer/registry/logic/compare/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Compare;

impl Node for Compare {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let a = ctx.num("a", 0.0);
        let b = ctx.num("b", 0.0);
        let operator = ctx.control_or("operator", Value::from("=="));
        let result = match &operator {
            Value::Str(s) => match s.as_str() {
                "==" => a == b,
                "!=" => a != b,
                ">" => a > b,
                ">=" => a >= b,
                "<" => a < b,
                "<=" => a <= b,
                _ => false,
            },
            _ => false,
        };
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Compare>("compare")];
