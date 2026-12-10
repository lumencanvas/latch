pub mod string_template;

use latch_value::Value;
use latch_value::json::stringify;
use latch_value::number::to_js_string;

/// `registry/string/strHelpers.ts` `toStr`: `''` for null and undefined, numbers and booleans as
/// `String(v)`, anything else as JSON.
pub fn to_str(v: &Value) -> String {
    match v {
        Value::Undefined | Value::Null => String::new(),
        Value::Str(s) => s.clone(),
        Value::Num(_) | Value::Bool(_) => to_js_string(v),
        other => stringify(other).unwrap_or_else(|| to_js_string(other)),
    }
}
