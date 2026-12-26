//! Plain objects as V8 keeps them: array-index keys first in ascending order, then other keys in
//! the order they were added. `Object.keys`, `for…in`, `JSON.stringify` and spreads all see that
//! order, so every object a node builds goes through [`set`].

use crate::{Map, UNDEFINED, Value};

/// An array index: the canonical decimal form of an integer below 2^32 - 1 (`"0"`, `"17"`; not
/// `"01"`, `"-1"`, `"1.5"`).
pub fn is_array_index(key: &str) -> bool {
    let b = key.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(u8::is_ascii_digit) {
        return false;
    }
    if b[0] == b'0' {
        return b.len() == 1;
    }
    key.parse::<u64>().is_ok_and(|n| n < 4_294_967_295)
}

/// `obj[key] = value` (CreateDataProperty): an existing key keeps its place.
pub fn set(map: &mut Map, key: String, value: Value) {
    if let Some(slot) = map.get_mut(&key) {
        *slot = value;
        return;
    }
    if is_array_index(&key) {
        let n: u64 = key.parse().expect("array index");
        let pos = map.keys().take_while(|k| is_array_index(k) && k.parse::<u64>().expect("array index") < n).count();
        map.shift_insert(pos, key, value);
    } else {
        map.insert(key, value);
    }
}

/// `v[key]` for the plain data nodes pass around: an object's own property, an array's index or
/// `length`, a string's index or `length`. Anything inherited (`toString`, `constructor`, array
/// methods) reads as `undefined` here, where JavaScript would give a function.
pub fn get<'a>(v: &'a Value, key: &str) -> std::borrow::Cow<'a, Value> {
    use std::borrow::Cow;
    match v {
        Value::Object(m) => Cow::Borrowed(m.get(key).unwrap_or(&UNDEFINED)),
        Value::Array(items) => {
            if key == "length" {
                return Cow::Owned(Value::Num(items.len() as f64));
            }
            match is_array_index(key).then(|| key.parse::<usize>().ok()).flatten() {
                Some(i) => Cow::Borrowed(items.get(i).unwrap_or(&UNDEFINED)),
                None => Cow::Borrowed(&UNDEFINED),
            }
        }
        // `blob.size`, `blob.type`.
        Value::Blob(b) => match key {
            "size" => Cow::Owned(Value::Num(b.bytes.len() as f64)),
            "type" => Cow::Owned(Value::Str(b.mime.clone())),
            _ => Cow::Borrowed(&UNDEFINED),
        },
        Value::F32(f) => {
            if key == "length" {
                return Cow::Owned(Value::Num(f.len() as f64));
            }
            if key == "byteLength" {
                return Cow::Owned(Value::Num((f.len() * 4) as f64));
            }
            match is_array_index(key).then(|| key.parse::<usize>().ok()).flatten().and_then(|i| f.get(i)) {
                Some(x) => Cow::Owned(Value::Num(f64::from(*x))),
                None => Cow::Borrowed(&UNDEFINED),
            }
        }
        Value::Bytes(b) => {
            if key == "length" || key == "byteLength" {
                return Cow::Owned(Value::Num(b.len() as f64));
            }
            match is_array_index(key).then(|| key.parse::<usize>().ok()).flatten().and_then(|i| b.get(i)) {
                Some(n) => Cow::Owned(Value::Num(f64::from(*n))),
                None => Cow::Borrowed(&UNDEFINED),
            }
        }
        Value::Str(s) => {
            let units: Vec<u16> = s.encode_utf16().collect();
            if key == "length" {
                return Cow::Owned(Value::Num(units.len() as f64));
            }
            match is_array_index(key).then(|| key.parse::<usize>().ok()).flatten().and_then(|i| units.get(i)) {
                Some(u) => Cow::Owned(Value::Str(String::from_utf16_lossy(&[*u]))),
                None => Cow::Borrowed(&UNDEFINED),
            }
        }
        _ => Cow::Borrowed(&UNDEFINED),
    }
}

/// What every plain object inherits from `Object.prototype`, with each one as `String()` prints it
/// (a function's source, or `{}` for the prototype itself through `__proto__`): reading one of
/// these on an object gives that member, not `undefined`.
pub const OBJECT_PROTOTYPE: &[(&str, &str)] = &[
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
    ("__proto__", "{}"),
    ("toLocaleString", "function toLocaleString() { [native code] }"),
];

/// The inherited member `key` names, as `String()` prints it (see [`OBJECT_PROTOTYPE`]).
pub fn inherited(key: &str) -> Option<&'static str> {
    OBJECT_PROTOTYPE.iter().find(|(k, _)| *k == key).map(|(_, s)| *s)
}
