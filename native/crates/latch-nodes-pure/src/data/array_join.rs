//! `array-join`: src/renderer/registry/data/array-join/node.ts

use crate::string::str_helpers::{to_str, unescape_separator};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

#[derive(Default)]
pub struct ArrayJoin;

impl Node for ArrayJoin {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let separator = match ctx.control("separator") {
            Value::Str(s) => unescape_separator(s),
            v if v.is_nullish() => ",".to_owned(),
            _ => return Err(NodeError::new("s.replace is not a function")),
        };
        let Value::Array(items) = ctx.input("array") else { return Ok(outputs([("result", Value::from(""))])) };
        // Objects and arrays as JSON; null and undefined empty.
        let parts: Vec<String> = items
            .iter()
            .map(|v| match v {
                Value::Null | Value::Undefined => String::new(),
                Value::Array(_) | Value::Object(_) | Value::Opaque(_) | Value::Bytes(_) | Value::F32(_) => to_str(v),
                other => to_js_string(other),
            })
            .collect();
        Ok(outputs([("result", Value::Str(parts.join(&separator)))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayJoin>("array-join")];
