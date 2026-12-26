//! `json-parse`: src/renderer/registry/data/json-parse/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::object::is_array_index;
use latch_value::regexp::RegExp;
use latch_value::{Value, json, strict_eq};
use std::sync::LazyLock;

/// `a.b[0]` → a, b, 0.
static PATH_SPLIT: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"[.[\]]", "").expect("valid"));

/// `parseCache`: the last input and path, and what they gave. The same input (`===`) and path
/// give the same outputs again, the same objects included.
#[derive(Default)]
pub struct JsonParse {
    cache: Option<(Value, Value, Outputs)>,
}

fn failed(message: String) -> Outputs {
    outputs([("output", Value::Null), ("error", Value::Str(message)), ("found", Value::Num(0.0))])
}

/// `hasOwnProperty`: a plain object's keys; an array's indexes and its `length`.
fn own(current: &Value, part: &str) -> Option<Value> {
    match current {
        Value::Object(m) => m.get(part).cloned(),
        Value::Array(a) if part == "length" => Some(Value::Num(a.len() as f64)),
        Value::Array(a) if is_array_index(part) => part.parse::<usize>().ok().and_then(|i| a.get(i).cloned()),
        _ => None,
    }
}

impl Node for JsonParse {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = ctx.input("input");
        let path = ctx.control_or("path", Value::from(""));
        if let Some((i, p, out)) = &self.cache
            && strict_eq(i, input)
            && strict_eq(p, &path)
        {
            return Ok(out.clone());
        }
        let out = compute(input, path.clone());
        self.cache = Some((input.clone(), path, out.clone()));
        Ok(out)
    }
}

fn compute(input: &Value, path: Value) -> Outputs {
    {
        if !input.truthy() {
            return outputs([("output", Value::Null), ("error", Value::Null), ("found", Value::Num(0.0))]);
        }
        let parsed = match input {
            Value::Str(s) => match json::parse(s) {
                Ok(v) => v,
                Err(message) => return failed(message),
            },
            other => other.clone(),
        };
        // `path.trim()` inside the try: a path that isn't text fails like a parse error.
        let Value::Str(path) = path else { return failed("path.trim is not a function".to_owned()) };
        if latch_value::number::js_trim(&path).is_empty() {
            return outputs([("output", parsed), ("found", Value::Num(1.0)), ("error", Value::Null)]);
        }
        // Own properties only: an inherited `constructor` or `toString` isn't in the JSON.
        let mut current = parsed;
        let mut found = true;
        for part in PATH_SPLIT.split(&path, None).into_iter().flatten().filter(|p| !p.is_empty()) {
            match own(&current, &part) {
                Some(v) => current = v,
                None => {
                    current = Value::Undefined;
                    found = false;
                    break;
                }
            }
        }
        outputs([("output", current), ("found", Value::Num(if found { 1.0 } else { 0.0 })), ("error", Value::Null)])
    }
}

pub const NODES: &[Ported] = &[Ported::new::<JsonParse>("json-parse")];
