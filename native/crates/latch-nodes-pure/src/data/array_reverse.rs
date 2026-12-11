//! `array-reverse`: src/renderer/registry/data/array-reverse/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ArrayReverse;

impl Node for ArrayReverse {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let result = if let Value::Array(items) = ctx.input("array") {
            items.iter().rev().cloned().collect()
        } else {
            Vec::new()
        };
        Ok(outputs([("result", Value::array(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayReverse>("array-reverse")];
