//! `match-value`: src/renderer/registry/logic/match-value/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_trim, string_to_number, to_js_string, to_number};

fn to_bool(v: &Value) -> bool {
    match v {
        Value::Str(s) => ["true", "1", "yes", "on"].contains(&js_trim(s).to_lowercase().as_str()),
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0,
        _ => false,
    }
}

fn to_num(v: &Value) -> f64 {
    match v {
        v if v.is_nullish() => f64::NAN,
        Value::Str(s) if js_trim(s).is_empty() => f64::NAN,
        v => to_number(v),
    }
}

#[derive(Default)]
pub struct MatchValue;

impl Node for MatchValue {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        let target = match ctx.control("target") {
            v if v.is_nullish() => String::new(),
            v => to_js_string(v),
        };
        let compare_type = ctx.control_or("type", Value::from("auto"));
        if target.is_empty() {
            return Ok(outputs([("result", Value::Num(0.0)), ("value", value)]));
        }
        let as_text = |v: &Value| if v.is_nullish() { String::new() } else { to_js_string(v) };
        let result = match &compare_type {
            Value::Str(s) if s == "number" => to_num(&value) == to_num(&Value::Str(target.clone())),
            Value::Str(s) if s == "string" => as_text(&value) == target,
            Value::Str(s) if s == "boolean" => to_bool(&value) == to_bool(&Value::Str(target.clone())),
            _ => {
                let t = js_trim(&target);
                if !t.is_empty() && string_to_number(t).is_finite() {
                    to_num(&value) == string_to_number(t)
                } else if t == "true" || t == "false" {
                    to_bool(&value) == (t == "true")
                } else {
                    as_text(&value) == target
                }
            }
        };
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 })), ("value", value)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MatchValue>("match-value")];
