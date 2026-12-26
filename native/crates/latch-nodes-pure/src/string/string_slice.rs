//! `string-slice`: src/renderer/registry/string/string-slice/node.ts

use super::str_helpers::to_str;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr;

#[derive(Default)]
pub struct StringSlice;

impl Node for StringSlice {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        let start = ctx.num("start", 0.0).trunc();
        let end = ctx.num("end", -1.0).trunc();
        if input.is_empty() {
            return Ok(outputs([("result", Value::from("")), ("length", Value::Num(0.0))]));
        }
        // End -1 means "through the last element"; other negatives follow JS slice.
        let result =
            if end == -1.0 { jsstr::slice(&input, start, None) } else { jsstr::slice(&input, start, Some(end)) };
        let length = jsstr::len(&result) as f64;
        Ok(outputs([("result", Value::Str(result)), ("length", Value::Num(length))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringSlice>("string-slice")];
