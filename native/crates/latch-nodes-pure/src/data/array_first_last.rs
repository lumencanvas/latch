//! `array-first-last`: src/renderer/registry/data/array-first-last/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ArrayFirstLast;

impl Node for ArrayFirstLast {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        match ctx.input("array") {
            Value::Array(items) if !items.is_empty() => Ok(outputs([
                ("first", items[0].clone()),
                ("last", items[items.len() - 1].clone()),
                ("length", Value::Num(items.len() as f64)),
            ])),
            _ => Ok(outputs([("first", Value::Undefined), ("last", Value::Undefined), ("length", Value::Num(0.0))])),
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayFirstLast>("array-first-last")];
