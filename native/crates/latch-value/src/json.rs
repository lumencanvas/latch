//! `JSON.stringify` with no replacer or indent.

use crate::Value;
use crate::number::number_to_string;

/// `JSON.stringify(v)`. `None` where JavaScript returns `undefined` (top-level `undefined`, and
/// values it can't represent here).
pub fn stringify(v: &Value) -> Option<String> {
    let mut out = String::new();
    write(v, &mut out).then_some(out)
}

fn write(v: &Value, out: &mut String) -> bool {
    match v {
        Value::Undefined | Value::Opaque(_) => return false,
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) => {
            if n.is_finite() {
                out.push_str(&number_to_string(*n));
            } else {
                out.push_str("null");
            }
        }
        Value::Str(s) => quote(s, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !write(item, out) {
                    out.push_str("null");
                }
            }
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            let mut first = true;
            for (k, item) in map {
                if matches!(item, Value::Undefined | Value::Opaque(_)) {
                    continue;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                quote(k, out);
                out.push(':');
                write(item, out);
            }
            out.push('}');
        }
    }
    true
}

/// `QuoteJSONString`: the short escapes, `\u00xx` (lowercase) for other control characters,
/// everything else (U+2028 included) as is.
pub fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}
