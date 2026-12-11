//! `array-get`: src/renderer/registry/data/array-get/node.ts

use super::value_helpers::parse_loose_json;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ArrayGet;

impl Node for ArrayGet {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let index = ctx.num("index", 0.0).floor();
        // Parsed once, so both misses give the same value.
        let parsed_default = parse_loose_json(&ctx.control_or("default", Value::from("")));
        let miss = |d: Value| Ok(outputs([("value", d), ("found", Value::Num(0.0))]));
        let Value::Array(items) = ctx.input("array") else { return miss(parsed_default) };
        // Negative indexes count from the end.
        let i = if index < 0.0 { items.len() as f64 + index } else { index };
        if i >= 0.0 && i < items.len() as f64 {
            return Ok(outputs([("value", items[i as usize].clone()), ("found", Value::Num(1.0))]));
        }
        miss(parsed_default)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayGet>("array-get")];
