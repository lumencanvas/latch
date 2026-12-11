//! `string-split`: src/renderer/registry/string/string-split/node.ts

use super::str_helpers::to_str;
use super::str_helpers::unescape_separator;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr;
use latch_value::number::{js_max, js_trim, to_uint32};

#[derive(Default)]
pub struct StringSplit;

impl Node for StringSplit {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // `unescapeSeparator(control ?? ',')`: a separator that isn't a string has no `replace`.
        let separator = match ctx.control("separator") {
            Value::Str(s) => unescape_separator(s),
            v if v.is_nullish() => ",".to_owned(),
            _ => return Err(NodeError::new("s.replace is not a function")),
        };
        let limit = js_max(0.0, ctx.num("limit", 0.0).floor());
        let trim = ctx.control_or("trim", Value::Bool(false)).truthy();
        if input.is_empty() {
            return Ok(outputs([
                ("parts", Value::array(Vec::new())),
                ("first", Value::from("")),
                ("count", Value::Num(0.0)),
            ]));
        }
        // An empty separator gives the whole string, not its characters.
        if separator.is_empty() {
            return Ok(outputs([
                ("parts", Value::array(vec![Value::from(input.as_str())])),
                ("first", Value::from(input.as_str())),
                ("count", Value::Num(1.0)),
            ]));
        }
        let raw = jsstr::split(&input, &separator, (limit > 0.0).then(|| to_uint32(limit)));
        let parts: Vec<String> = if trim { raw.iter().map(|p| js_trim(p).to_owned()).collect() } else { raw };
        let first = parts.first().cloned().unwrap_or_default();
        let count = parts.len() as f64;
        Ok(outputs([
            ("parts", Value::array(parts.into_iter().map(Value::Str).collect())),
            ("first", Value::Str(first)),
            ("count", Value::Num(count)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringSplit>("string-split")];
