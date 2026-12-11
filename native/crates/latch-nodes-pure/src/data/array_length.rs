//! `array-length`: src/renderer/registry/data/array-length/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ArrayLength;

impl Node for ArrayLength {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let len = if let Value::Array(items) = ctx.input("array") { items.len() } else { 0 };
        Ok(outputs([("length", Value::Num(len as f64)), ("isEmpty", Value::Num(if len == 0 { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayLength>("array-length")];
