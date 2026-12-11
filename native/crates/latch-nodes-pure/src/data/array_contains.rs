//! `array-contains`: src/renderer/registry/data/array-contains/node.ts

use super::value_helpers::{parse_loose_json, same_value};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct ArrayContains;

impl Node for ArrayContains {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let array = ctx.input("array");
        let value = match ctx.input("value") {
            v if !v.is_nullish() => v.clone(),
            _ => parse_loose_json(ctx.control("value")),
        };
        let Value::Array(items) = array else {
            return Ok(outputs([("result", Value::Num(0.0)), ("index", Value::Num(-1.0))]));
        };
        let index = items.iter().position(|item| same_value(item, &value));
        Ok(outputs([
            ("result", Value::Num(if index.is_some() { 1.0 } else { 0.0 })),
            ("index", Value::Num(index.map_or(-1.0, |i| i as f64))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayContains>("array-contains")];
