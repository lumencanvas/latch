//! `to-string`: src/renderer/registry/data/to-string/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::json::{stringify, stringify_with_space};
use latch_value::number::{js_max, js_min, js_trim, string_to_number, to_fixed, to_js_string};

#[derive(Default)]
pub struct ToString;

impl Node for ToString {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let format = ctx.control_or("format", Value::from("default"));
        // toFixed throws outside 0-100, so clamp (NaN acts as 0, as toFixed reads it).
        let precision = js_max(0.0, js_min(100.0, ctx.num("precision", 2.0).floor()));
        let precision = if precision.is_nan() { 0 } else { precision as usize };
        let result = if format.is_str("json") {
            stringify_with_space(&normalize_bytes(value), 2).unwrap_or_else(|| to_js_string(value))
        } else if format.is_str("fixed") {
            // Numeric strings format too.
            match value {
                Value::Num(n) => to_fixed(*n, precision),
                Value::Str(s) if !js_trim(s).is_empty() && string_to_number(s).is_finite() => {
                    to_fixed(string_to_number(s), precision)
                }
                other => to_js_string(other),
            }
        } else {
            match value {
                Value::Null => "null".to_owned(),
                Value::Undefined => "undefined".to_owned(),
                Value::Array(_) | Value::Object(_) | Value::Opaque(_) | Value::Bytes(_) | Value::F32(_) => {
                    stringify(&normalize_bytes(value)).unwrap_or_else(|| to_js_string(value))
                }
                other => to_js_string(other),
            }
        };
        Ok(outputs([("result", Value::Str(result))]))
    }
}

/// `normalizeBytes`: a typed array as a plain array of its numbers (top level only).
fn normalize_bytes(v: &Value) -> Value {
    match v {
        Value::Bytes(b) => Value::array(b.iter().map(|n| Value::Num(f64::from(*n))).collect()),
        Value::F32(f) => Value::array(f.iter().map(|x| Value::Num(f64::from(*x))).collect()),
        other => other.clone(),
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ToString>("to-string")];
