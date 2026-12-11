//! src/renderer/registry/data/pathHelpers.ts: dotted paths for object-get / -has / -set.

use latch_core::NodeError;
use latch_value::number::{number_to_string, to_number, to_uint32};
use latch_value::object::{self, is_array_index};
use latch_value::regexp::RegExp;
use latch_value::{Map, Value, jsstr};
use std::sync::LazyLock;

/// Path segments that are never walked or written (prototype-pollution guard).
pub const FORBIDDEN_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// Members every plain object inherits from `Object.prototype` (besides the forbidden ones):
/// reading one gives a function, not `undefined`.
const INHERITED: [&str; 9] = [
    "toString",
    "toLocaleString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
];

/// The longest an array may grow by one write. JavaScript makes a sparse array; here every slot
/// is real, so a write far past the end is refused instead of allocating gigabytes.
const MAX_GROWTH: usize = 1 << 20;

static BRACKET_INDEX: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"\[(\d+)\]", "g").expect("valid"));
static DIGITS: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^\d+$", "").expect("valid"));

/// `asPath`: text as it is, a finite number as its digits, anything else no path.
fn as_path(path: &Value) -> String {
    match path {
        Value::Str(s) => s.clone(),
        Value::Num(n) if n.is_finite() => number_to_string(*n),
        _ => String::new(),
    }
}

/// `"items[0].name"` → `["items", "0", "name"]`.
fn segments(path: &str) -> Vec<String> {
    jsstr::split(&BRACKET_INDEX.replace(path, ".$1"), ".", None)
}

/// `getByPath`: own properties only (and an array's `length`); `found` is false for a missing
/// step and for a value that is `undefined`.
pub fn get_by_path(obj: &Value, path: &Value) -> (Value, bool) {
    let path = as_path(path);
    if path.is_empty() || obj.is_nullish() {
        return (Value::Undefined, false);
    }
    let mut current = obj.clone();
    for part in segments(&path) {
        let next = match &current {
            Value::Object(m) => m.get(&part).cloned(),
            Value::Array(a) if part == "length" => Some(Value::Num(a.len() as f64)),
            Value::Array(a) if is_array_index(&part) => part.parse::<usize>().ok().and_then(|i| a.get(i).cloned()),
            // Primitives aren't objects; an opaque value's own properties aren't known here.
            _ => None,
        };
        match next {
            Some(v) => current = v,
            None => return (Value::Undefined, false),
        }
    }
    let found = current != Value::Undefined;
    (current, found)
}

/// `{ ...v }`: an object's own properties, a string's code units by index, nothing for other
/// primitives (and for an opaque value, whose properties aren't known here).
fn spread(v: &Value) -> Map {
    match v {
        Value::Object(m) => (**m).clone(),
        Value::Array(a) => a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect(),
        Value::Str(s) => jsstr::units(s)
            .iter()
            .enumerate()
            .map(|(i, &u)| (i.to_string(), Value::Str(jsstr::from_units(&[u]))))
            .collect(),
        _ => Map::new(),
    }
}

/// `container[key]` as JavaScript reads it when walking: own data, an array's length, and for
/// the members every object inherits, a function (`Some(Opaque)`-like: it spreads to `{}`).
fn read(container: &Value, key: &str) -> Option<Value> {
    match container {
        Value::Object(m) => match m.get(key) {
            Some(v) => Some(v.clone()),
            None if INHERITED.contains(&key) => Some(Value::Null), // a function: spreads to {}
            None => None,
        },
        Value::Array(a) if key == "length" => Some(Value::Num(a.len() as f64)),
        Value::Array(a) if is_array_index(key) => key.parse::<usize>().ok().and_then(|i| a.get(i).cloned()),
        // A named property on an array: the methods every array inherits are functions.
        Value::Array(_) => (INHERITED.contains(&key) || ARRAY_METHODS.contains(&key)).then_some(Value::Null),
        _ => None,
    }
}

const ARRAY_METHODS: [&str; 12] =
    ["at", "concat", "filter", "find", "forEach", "includes", "indexOf", "join", "map", "pop", "push", "slice"];

/// `container[key] = value`, with an array's `length` set as JavaScript sets it (ArraySetLength:
/// a RangeError unless the value is a whole number below 2^32). A named property on an array
/// isn't kept: JSON and every recording drop it too.
fn put(container: &mut Value, key: &str, value: Value) -> Result<(), NodeError> {
    match container {
        Value::Object(m) => object::set(std::sync::Arc::make_mut(m), key.to_owned(), value),
        Value::Array(a) if key == "length" => {
            let n = to_number(&value);
            let len = to_uint32(n);
            if f64::from(len) != n {
                return Err(NodeError::new("Invalid array length"));
            }
            let a = std::sync::Arc::make_mut(a);
            grow(a, len as usize)?;
            a.truncate(len as usize);
        }
        Value::Array(a) if is_array_index(key) => {
            let i: usize = key.parse().map_err(|_| NodeError::new("Invalid array index"))?;
            let a = std::sync::Arc::make_mut(a);
            grow(a, i + 1)?;
            a[i] = value;
        }
        _ => {}
    }
    Ok(())
}

fn grow(a: &mut Vec<Value>, len: usize) -> Result<(), NodeError> {
    if len > a.len() {
        if len - a.len() > MAX_GROWTH {
            return Err(NodeError::new("array too long to hold natively"));
        }
        a.resize(len, Value::Undefined);
    }
    Ok(())
}

/// `setByPath`: a copy with the value set, every container along the path copied; paths through a
/// forbidden key leave the object as it was.
pub fn set_by_path(obj: &Value, path: &Value, value: Value) -> Result<Value, NodeError> {
    let path = as_path(path);
    if path.is_empty() {
        return Ok(obj.clone());
    }
    let parts = segments(&path);
    if parts.iter().any(|p| FORBIDDEN_KEYS.contains(&p.as_str())) {
        return Ok(obj.clone());
    }
    // `[...obj]`: a new array even when the write changes nothing in it (a named key), so the
    // result is never the input's own reference.
    let mut result = match obj {
        Value::Array(a) => Value::array(a.to_vec()),
        other => Value::object(spread(other)),
    };
    assign(&mut result, &parts, value)?;
    Ok(result)
}

fn assign(container: &mut Value, parts: &[String], value: Value) -> Result<(), NodeError> {
    let (part, rest) = parts.split_first().expect("a path has a segment");
    if rest.is_empty() {
        return put(container, part, value);
    }
    let mut child = match read(container, part) {
        None | Some(Value::Undefined) => {
            if DIGITS.test(&rest[0]) {
                Value::array(Vec::new())
            } else {
                Value::object(Map::new())
            }
        }
        Some(Value::Array(a)) => Value::array(a.to_vec()),
        Some(other) => Value::object(spread(&other)),
    };
    assign(&mut child, rest, value)?;
    put(container, part, child)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_set_on_an_array_is_always_a_new_array() {
        // `[...obj]` even when the write changes nothing in it (a named key on an array).
        let list = Value::array(vec![Value::from("build")]);
        let out = set_by_path(&list, &Value::from("foo"), Value::Num(1.0)).unwrap();
        assert!(!out.same_ref(&list), "a named key leaves the array as it was, but not the same one");
        let nested = Value::object([("a".to_owned(), list.clone())].into_iter().collect());
        let out = set_by_path(&nested, &Value::from("a.foo"), Value::Num(1.0)).unwrap();
        let Value::Object(m) = out else { panic!() };
        assert!(!m["a"].same_ref(&list), "every container along the path is copied");
    }
}
