//! `to-array`: src/renderer/registry/data/to-array/node.ts

use crate::string::str_helpers::unescape_separator;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_trim, to_number};
use latch_value::{Value, jsstr, object};

/// The most elements an array-like may give natively; JavaScript would try for up to 2^32 − 1.
const MAX_ARRAY_LIKE: f64 = 1_048_576.0;

#[derive(Default)]
pub struct ToArray;

/// `Array.from(arrayLike)` for a plain object with a `length`: `ToLength`, then each index.
fn from_array_like(obj: &Value) -> Result<Vec<Value>, NodeError> {
    let len = to_number(&object::get(obj, "length"));
    let len = if len.is_nan() || len <= 0.0 { 0.0 } else { len.floor().min(9_007_199_254_740_991.0) };
    if len > 4_294_967_295.0 {
        return Err(NodeError::new("Invalid array length"));
    }
    if len > MAX_ARRAY_LIKE {
        return Err(NodeError::new("array-like too long to copy natively"));
    }
    Ok((0..len as usize).map(|i| object::get(obj, &i.to_string()).into_owned()).collect())
}

impl Node for ToArray {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let mode = ctx.control_or("mode", Value::from("wrap"));
        let separator = match ctx.control("separator") {
            Value::Str(s) => unescape_separator(s),
            v if v.is_nullish() => ",".to_owned(),
            _ => return Err(NodeError::new("s.replace is not a function")),
        };
        let trim = ctx.control_or("trim", Value::Bool(false)).truthy();
        // Nothing to convert: an empty array.
        if value.is_nullish() {
            return Ok(outputs([("result", Value::array(Vec::new()))]));
        }
        // `wrap` and `from` pass an array on as it is: the same reference.
        if !mode.is_str("split")
            && let Value::Array(_) = value
        {
            return Ok(outputs([("result", value.clone())]));
        }
        let result = if mode.is_str("split") {
            match value {
                Value::Str(s) if separator.is_empty() => vec![Value::Str(s.clone())],
                Value::Str(s) => jsstr::split(s, &separator, None)
                    .into_iter()
                    .map(|p| Value::Str(if trim { js_trim(&p).to_owned() } else { p }))
                    .collect(),
                other => vec![other.clone()],
            }
        } else if mode.is_str("from") {
            match value {
                // A plain object has no iterator; one with a `length` is array-like.
                Value::Object(m) if m.contains_key("length") => from_array_like(value)?,
                other => vec![other.clone()],
            }
        } else {
            vec![value.clone()]
        };
        Ok(outputs([("result", Value::array(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ToArray>("to-array")];
