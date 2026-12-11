//! `subflow-input`: src/renderer/registry/subflows/subflow-input/node.ts.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{to_js_string, to_number};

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
        "boolean" => Value::Bool(
            *raw == Value::Bool(true) || latch_value::number::js_trim(&to_js_string(raw)).to_lowercase() == "true",
        ),
        "trigger" => Value::Undefined,
        _ => raw.clone(),
    }
}

/// `subflow-input`: the wire into the instance's port, else the instance's own value for it, else
/// the Default; nothing at all leaves the node it feeds on its own setting.
#[derive(Default)]
pub struct SubflowInput;

impl Node for SubflowInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut wired = ctx.input("value").clone();
        let port_type = ctx.str("portType", "any");
        // A Replicator copy with Split lists on takes its own item of a wired list (an array port
        // wants the whole list).
        if let Value::Num(k) = ctx.control("_spreadIndex")
            && let Value::Array(list) = &wired
            && port_type != "array"
        {
            wired = if list.is_empty() {
                Value::Undefined
            } else {
                let i = k % list.len() as f64;
                if i >= 0.0 && i.fract() == 0.0 { list[i as usize].clone() } else { Value::Undefined }
            };
        }
        let own = ctx.control("_instanceValue");
        let value = if wired != Value::Undefined {
            wired
        } else if *own != Value::Undefined {
            own.clone()
        } else {
            subflow_default(ctx.control("defaultValue"), &port_type)
        };
        Ok(if value == Value::Undefined { Outputs::new() } else { outputs([("value", value)]) })
    }
}

pub const NODES: &[Ported] = &[Ported::new::<SubflowInput>("subflow-input")];
