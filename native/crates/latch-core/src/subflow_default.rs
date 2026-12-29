//! `utils/subflowDefault.ts`: a Subflow Input's Default as its port's type, and which port types a
//! Subflow node gets its own value for. The Subflow Input node, the expansion and the editor's
//! instance sync all read them.

use latch_value::Value;
use latch_value::number::{js_trim, to_js_string, to_number};

/// The port types a Subflow node gets its own value for (`PARAM_PORT_TYPES`): a control on the
/// node.
pub const PARAM_PORT_TYPES: [&str; 3] = ["number", "string", "boolean"];

/// `subflowDefault`: a Subflow Input's Default (saved as text) as its port's type; `''` is none.
pub fn subflow_default(raw: &Value, port_type: &str) -> Value {
    if raw.is_nullish() || matches!(raw, Value::Str(s) if s.is_empty()) {
        return Value::Undefined;
    }
    match port_type {
        "number" => {
            // `Number(String(raw).trim())`: Number trims as well.
            let n = match raw {
                Value::Num(n) => *n,
                other => to_number(&Value::Str(to_js_string(other))),
            };
            if n.is_finite() { Value::Num(n) } else { Value::Undefined }
        }
        "boolean" => Value::Bool(*raw == Value::Bool(true) || js_trim(&to_js_string(raw)).to_lowercase() == "true"),
        "trigger" => Value::Undefined,
        _ => raw.clone(),
    }
}
