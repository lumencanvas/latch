//! `string-contains`: src/renderer/registry/string/string-contains/node.ts

use super::str_helpers::to_str;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr;

#[derive(Default)]
pub struct StringContains;

impl Node for StringContains {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // Search can be typed (input wins when wired).
        let search = to_str(match ctx.input("search") {
            v if !v.is_nullish() => v,
            _ => ctx.control("search"),
        });
        let case_sensitive = ctx.control_or("caseSensitive", Value::Bool(true)).truthy();
        if input.is_empty() || search.is_empty() {
            return Ok(outputs([("result", Value::Num(0.0)), ("index", Value::Num(-1.0))]));
        }
        let index = if case_sensitive {
            jsstr::index_of(&input, &search)
        } else {
            jsstr::index_of(&jsstr::to_lower(&input), &jsstr::to_lower(&search))
        };
        Ok(outputs([
            ("result", Value::Num(if index.is_some() { 1.0 } else { 0.0 })),
            ("index", Value::Num(index.map_or(-1.0, |i| i as f64))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringContains>("string-contains")];
