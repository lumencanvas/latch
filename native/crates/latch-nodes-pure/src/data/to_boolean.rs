//! `to-boolean`: src/renderer/registry/data/to-boolean/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr::to_lower;
use latch_value::number::js_trim;

#[derive(Default)]
pub struct ToBoolean;

impl Node for ToBoolean {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let result = if ctx.control_or("mode", Value::from("truthy")).is_str("strict") {
            // Explicit tokens only.
            match value {
                Value::Str(s) => ["true", "1", "yes", "on"].contains(&to_lower(js_trim(s)).as_str()),
                Value::Bool(true) => true,
                Value::Num(n) => *n == 1.0,
                _ => false,
            }
        } else {
            value.truthy()
        };
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ToBoolean>("to-boolean")];
