//! `array-filter-nulls`: src/renderer/registry/data/array-filter-nulls/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct ArrayFilterNulls;

impl Node for ArrayFilterNulls {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let remove_empty = ctx.control_or("removeEmpty", Value::Bool(true)).truthy();
        let remove_nan = ctx.control_or("removeNaN", Value::Bool(false)).truthy();
        let Value::Array(items) = ctx.input("array") else {
            return Ok(outputs([("result", Value::array(Vec::new())), ("removed", Value::Num(0.0))]));
        };
        let kept: Vec<Value> = items
            .iter()
            .filter(|item| match item {
                Value::Null | Value::Undefined => false,
                Value::Str(s) if remove_empty && s.is_empty() => false,
                Value::Num(n) if remove_nan && n.is_nan() => false,
                _ => true,
            })
            .cloned()
            .collect();
        let removed = (items.len() - kept.len()) as f64;
        Ok(outputs([("result", Value::array(kept)), ("removed", Value::Num(removed))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayFilterNulls>("array-filter-nulls")];
