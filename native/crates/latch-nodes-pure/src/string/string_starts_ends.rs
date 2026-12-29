//! `string-starts-ends`: src/renderer/registry/string/string-starts-ends/node.ts

use super::str_helpers::to_str;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr;

#[derive(Default)]
pub struct StringStartsEnds;

impl Node for StringStartsEnds {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // Search can be typed (input wins when wired).
        let search = to_str(match ctx.input("search") {
            v if !v.is_nullish() => v,
            _ => ctx.control("search"),
        });
        let case_sensitive = ctx.control_or("caseSensitive", Value::Bool(true)).truthy();
        if input.is_empty() || search.is_empty() {
            return Ok(outputs([("startsWith", Value::Num(0.0)), ("endsWith", Value::Num(0.0))]));
        }
        let (input, search) =
            if case_sensitive { (input, search) } else { (jsstr::to_lower(&input), jsstr::to_lower(&search)) };
        Ok(outputs([
            ("startsWith", Value::Num(if input.starts_with(&search) { 1.0 } else { 0.0 })),
            ("endsWith", Value::Num(if input.ends_with(&search) { 1.0 } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringStartsEnds>("string-starts-ends")];
