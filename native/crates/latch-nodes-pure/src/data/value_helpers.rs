//! src/renderer/registry/data/valueHelpers.ts: shared by the data and logic nodes.

use latch_value::{Value, json, strict_eq};

const MAX_DEPTH: usize = 32;
const MAX_NODES: i64 = 20_000;

/// `isPlainData`: arrays and plain objects.
pub fn is_plain_data(v: &Value) -> bool {
    matches!(v, Value::Array(_) | Value::Object(_))
}

fn both_nan(a: &Value, b: &Value) -> bool {
    matches!((a, b), (Value::Num(x), Value::Num(y)) if x.is_nan() && y.is_nan())
}

/// `sameValue`: SameValueZero for primitives (NaN equals NaN, `1 !== '1'`), deep comparison for
/// plain arrays and objects (key order ignored, at most 32 levels and 20,000 containers), and
/// never equal for anything else. One array or object is equal to itself at any size or depth
/// (`strict_eq` sees the shared `Arc`), as `a === b` makes it in JavaScript.
pub fn same_value(a: &Value, b: &Value) -> bool {
    let mut budget = MAX_NODES;
    eq(a, b, 0, &mut budget)
}

fn eq(x: &Value, y: &Value, depth: usize, budget: &mut i64) -> bool {
    if strict_eq(x, y) || both_nan(x, y) {
        return true;
    }
    if !is_plain_data(x) || !is_plain_data(y) {
        return false;
    }
    if matches!(x, Value::Array(_)) != matches!(y, Value::Array(_)) {
        return false;
    }
    if depth > MAX_DEPTH {
        return false;
    }
    *budget -= 1;
    if *budget < 0 {
        return false;
    }
    match (x, y) {
        (Value::Array(xa), Value::Array(ya)) => {
            xa.len() == ya.len() && xa.iter().zip(ya.iter()).all(|(a, b)| eq(a, b, depth + 1, budget))
        }
        (Value::Object(xo), Value::Object(yo)) => {
            xo.len() == yo.len() && xo.iter().all(|(k, v)| yo.get(k).is_some_and(|w| eq(v, w, depth + 1, budget)))
        }
        _ => false,
    }
}

/// `parseLooseJson`: a string that is valid JSON becomes its value, other text stays text, `''`
/// is unset; non-strings pass through.
pub fn parse_loose_json(text: &Value) -> Value {
    match text {
        Value::Str(s) if s.is_empty() => Value::Undefined,
        Value::Str(s) => json::parse(s).unwrap_or_else(|_| text.clone()),
        other => other.clone(),
    }
}
