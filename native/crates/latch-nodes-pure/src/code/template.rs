//! `template`: `templateExecutor` in src/renderer/engine/executors/code.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{number_to_string, to_fixed, to_js_string};
use latch_value::{Value, json};

/// Disconnected, these print as nothing; any other unknown name stays as written.
const TEMPLATE_PORTS: &[&str] = &["a", "b", "c", "d", "time", "frame"];

/// What a plain object inherits, as `String()` prints it: `{{toString}}` finds these.
const INHERITED: &[(&str, &str)] = &[
    ("constructor", "function Object() { [native code] }"),
    ("__defineGetter__", "function __defineGetter__() { [native code] }"),
    ("__defineSetter__", "function __defineSetter__() { [native code] }"),
    ("hasOwnProperty", "function hasOwnProperty() { [native code] }"),
    ("__lookupGetter__", "function __lookupGetter__() { [native code] }"),
    ("__lookupSetter__", "function __lookupSetter__() { [native code] }"),
    ("isPrototypeOf", "function isPrototypeOf() { [native code] }"),
    ("propertyIsEnumerable", "function propertyIsEnumerable() { [native code] }"),
    ("toString", "function toString() { [native code] }"),
    ("valueOf", "function valueOf() { [native code] }"),
    // `Object.prototype` itself, through JSON.stringify.
    ("__proto__", "{}"),
    ("toLocaleString", "function toLocaleString() { [native code] }"),
];

#[derive(Default)]
pub struct Template;

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// One `{{key}}`'s replacement, or `None` to leave it as written.
fn render(ctx: &Ctx<'_>, time: &str, key: &str) -> Option<String> {
    let value = match key {
        "time" => return Some(time.to_owned()),
        "frame" => Value::Num(ctx.frame_count),
        _ => match ctx.inputs.get(key) {
            Some(v) => v.clone(),
            None => {
                return INHERITED
                    .iter()
                    .find(|(k, _)| *k == key)
                    .map(|(_, s)| (*s).to_owned())
                    .or_else(|| TEMPLATE_PORTS.contains(&key).then(String::new));
            }
        },
    };
    Some(match &value {
        Value::Undefined | Value::Null => return TEMPLATE_PORTS.contains(&key).then(String::new),
        // Integers print as they are; fractions with two decimals.
        Value::Num(n) if n.fract() == 0.0 => number_to_string(*n),
        Value::Num(n) => to_fixed(*n, 2),
        Value::Array(_) | Value::Object(_) => json::stringify(&value).unwrap_or_else(|| to_js_string(&value)),
        other => to_js_string(other),
    })
}

impl Node for Template {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let template = ctx.control_or("template", Value::from(""));
        if !template.truthy() {
            return Ok(outputs([("output", Value::from(""))]));
        }
        // `template.replace` on something that isn't text throws; the catch outputs it as it is.
        let Value::Str(template) = template else { return Ok(outputs([("output", template)])) };
        let time = to_fixed(ctx.total_time, 2);
        // `/\{\{(\w+)\}\}/g`: a word between double braces, left to right.
        let b = template.as_bytes();
        let mut out = String::with_capacity(template.len());
        let (mut i, mut copied) = (0, 0);
        while i + 1 < b.len() {
            if b[i] == b'{' && b[i + 1] == b'{' {
                let mut j = i + 2;
                while j < b.len() && is_word(b[j]) {
                    j += 1;
                }
                if j > i + 2 && b[j..].starts_with(b"}}") {
                    if let Some(text) = render(ctx, &time, &template[i + 2..j]) {
                        out.push_str(&template[copied..i]);
                        out.push_str(&text);
                        copied = j + 2;
                    }
                    i = j + 2;
                    continue;
                }
            }
            i += 1;
        }
        out.push_str(&template[copied..]);
        Ok(outputs([("output", Value::Str(out))]))
    }
}
