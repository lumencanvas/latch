//! `string-concat`: src/renderer/registry/string/string-concat/node.ts

use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::to_js_string;

#[derive(Default)]
pub struct StringConcat;

impl Node for StringConcat {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let parts: Vec<String> =
            ["a", "b", "c", "d"].iter().map(|id| to_str(ctx.input(id))).filter(|s| !s.is_empty()).collect();
        // `parts.join(separator)`: the separator as `String(separator)`.
        let separator = match ctx.control("separator") {
            v if v.is_nullish() => String::new(),
            v => to_js_string(v),
        };
        Ok(outputs([("result", Value::Str(parts.join(&separator)))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringConcat>("string-concat")];
