//! Values as LATCH's TypeScript executors see them, and the JavaScript conversions they rely on.
//!
//! Executors pass JavaScript values between nodes: numbers that may be NaN or -0, strings where
//! numbers were expected, `undefined` and `null`, arrays, objects with ordered keys. A native
//! executor only behaves like its TypeScript original if every conversion is JavaScript's, so they
//! all live here, written once (RUST_REWORK_PLAN_2026-12.md §1.1). The replay vectors check this
//! crate directly (`tests/semantics.rs`) as well as through every node.
//!
//! How values are held, and where that differs from JavaScript (each a deliberate choice; the
//! full list is "Known differences" in native/README.md):
//! - Strings are UTF-8 (`String`); JavaScript's are UTF-16. String operations that index or
//!   measure go through `jsstr`, in UTF-16 code units. A lone surrogate can't be held and becomes
//!   U+FFFD, as every UTF-8 exit of a browser makes it.
//! - Arrays and objects are shared (`Arc`), so a copy is a new reference to the same value, and
//!   `strict_eq` compares them by identity, as `===` does. A node must copy where its TypeScript
//!   copies, and keep the reference where it keeps one.
//! - Objects keep V8's key order: integer-like keys first, ascending, then insertion order
//!   (`object::set`).
//! - Arrays have no holes.

pub mod base64;
pub mod color;
pub mod date;
pub mod json;
pub mod jsstr;
pub mod math;
pub mod number;
pub mod object;
pub mod regexp;
pub mod sort;
pub mod tagged;

use indexmap::IndexMap;
use std::sync::Arc;

/// An ordered string-keyed map, as a JavaScript object or a `Map<string, unknown>` iterates.
pub type Map = IndexMap<String, Value>;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    /// Shared, as a JavaScript array is: cloning a value (passing it down a wire) is O(1), and two
    /// values holding the same `Arc` are the same array (`===`, [`Value::same_ref`]). Mutate with
    /// `Arc::make_mut`, which copies only when the array is shared.
    Array(Arc<Vec<Value>>),
    /// Shared like [`Value::Array`].
    Object(Arc<Map>),
    /// Something the native side can't represent (a texture, a function, a Map). Carries the
    /// constructor name.
    Opaque(String),
    /// A `Uint8Array` (BLE values, serial and CLASP bytes): its bytes. Shared like [`Value::Array`].
    /// An object to JavaScript: `String()` joins the bytes with commas and `JSON.stringify` writes
    /// it as `{"0":…}`, as a `Uint8Array` does.
    Bytes(Arc<Vec<u8>>),
    /// A `Float32Array` (EEG sample blocks): its numbers. Shared like [`Value::Array`], and read
    /// as JavaScript reads one, as [`Value::Bytes`] is.
    F32(Arc<Vec<f32>>),
    /// A `Blob` (a recording, FFmpeg's result): its type and bytes. Shared like [`Value::Array`].
    /// To JavaScript an object whose `size` and `type` read, `String()` of which is
    /// `[object Blob]` and `JSON.stringify` of which is `{}`.
    Blob(Arc<Blob>),
}

/// What a [`Value::Blob`] holds: `blob.type` and its bytes.
#[derive(Clone, Debug, PartialEq)]
pub struct Blob {
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// `undefined`, for returning by reference.
pub static UNDEFINED: Value = Value::Undefined;

impl Value {
    /// An array value.
    pub fn array(items: Vec<Value>) -> Value {
        Value::Array(Arc::new(items))
    }

    /// An object value.
    pub fn object(map: Map) -> Value {
        Value::Object(Arc::new(map))
    }

    /// A `Uint8Array` value.
    pub fn bytes(bytes: Vec<u8>) -> Value {
        Value::Bytes(Arc::new(bytes))
    }

    /// A `Float32Array` value.
    pub fn f32s(values: Vec<f32>) -> Value {
        Value::F32(Arc::new(values))
    }

    /// `new Blob([bytes], { type })`.
    pub fn blob(mime: impl Into<String>, bytes: Vec<u8>) -> Value {
        Value::Blob(Arc::new(Blob { mime: mime.into(), bytes }))
    }

    /// The same array or object (JavaScript's `===` on two objects): both hold one allocation.
    /// False for everything else, primitives included; compare those by value.
    pub fn same_ref(&self, other: &Value) -> bool {
        match (self, other) {
            (Value::Array(a), Value::Array(b)) => Arc::ptr_eq(a, b),
            (Value::Object(a), Value::Object(b)) => Arc::ptr_eq(a, b),
            (Value::Bytes(a), Value::Bytes(b)) => Arc::ptr_eq(a, b),
            (Value::F32(a), Value::F32(b)) => Arc::ptr_eq(a, b),
            (Value::Blob(a), Value::Blob(b)) => Arc::ptr_eq(a, b),
            _ => false,
        }
    }

    /// `undefined` or `null`: what `??` replaces.
    pub fn is_nullish(&self) -> bool {
        matches!(self, Value::Undefined | Value::Null)
    }

    /// JavaScript's `typeof`.
    pub fn type_of(&self) -> &'static str {
        match self {
            Value::Undefined => "undefined",
            Value::Null
            | Value::Array(_)
            | Value::Object(_)
            | Value::Opaque(_)
            | Value::Bytes(_)
            | Value::F32(_)
            | Value::Blob(_) => "object",
            Value::Bool(_) => "boolean",
            Value::Num(_) => "number",
            Value::Str(_) => "string",
        }
    }

    /// `v === "…"`: a string with exactly this content.
    pub fn is_str(&self, s: &str) -> bool {
        matches!(self, Value::Str(x) if x == s)
    }

    /// `typeof v === 'number'`, as the number.
    pub fn as_num(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }

    /// JavaScript truthiness (`Boolean(v)`).
    pub fn truthy(&self) -> bool {
        match self {
            Value::Undefined | Value::Null => false,
            Value::Bool(b) => *b,
            Value::Num(n) => *n != 0.0 && !n.is_nan(),
            Value::Str(s) => !s.is_empty(),
            Value::Array(_)
            | Value::Object(_)
            | Value::Opaque(_)
            | Value::Bytes(_)
            | Value::F32(_)
            | Value::Blob(_) => true,
        }
    }
}

impl From<f64> for Value {
    fn from(n: f64) -> Self {
        Value::Num(n)
    }
}
impl From<bool> for Value {
    fn from(b: bool) -> Self {
        Value::Bool(b)
    }
}
impl From<&str> for Value {
    fn from(s: &str) -> Self {
        Value::Str(s.to_owned())
    }
}
impl From<String> for Value {
    fn from(s: String) -> Self {
        Value::Str(s)
    }
}

/// JavaScript's `===`. Two arrays or objects are equal only when they are one shared value
/// ([`Value::same_ref`]), as two JavaScript objects are only when they are one reference.
pub fn strict_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Num(x), Value::Num(y)) => x == y,
        (Value::Str(x), Value::Str(y)) => x == y,
        // A handle names one object (a texture, a device, pixels read back): the same name, the
        // same one.
        (Value::Opaque(x), Value::Opaque(y)) => x == y,
        // Two arrays or objects: the same one.
        _ => a.same_ref(b),
    }
}

/// SameValue, `Object.is`: `===`, except that NaN equals NaN and 0 is not -0.
pub fn same_value(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()),
        _ => strict_eq(a, b),
    }
}

/// SameValueZero, the equality of `Map` keys, `Set`s and `includes`: `===`, except that NaN equals
/// NaN.
pub fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) if x.is_nan() && y.is_nan() => true,
        _ => strict_eq(a, b),
    }
}

/// JavaScript's `+`: string concatenation if either side becomes a string, else addition.
pub fn js_add(a: &Value, b: &Value) -> Value {
    let pa = number::to_primitive(a);
    let pb = number::to_primitive(b);
    if matches!(pa, Value::Str(_)) || matches!(pb, Value::Str(_)) {
        let mut s = number::to_js_string(&pa);
        s.push_str(&number::to_js_string(&pb));
        Value::Str(s)
    } else {
        Value::Num(number::to_number(&pa) + number::to_number(&pb))
    }
}

/// JavaScript's `==` (IsLooselyEqual). Arrays and objects equal only themselves, which vectors
/// can't show, so two of them are never equal here.
pub fn loose_eq(a: &Value, b: &Value) -> bool {
    use Value::*;
    let is_obj = |v: &Value| matches!(v, Array(_) | Object(_) | Opaque(_) | Bytes(_) | F32(_) | Blob(_));
    match (a, b) {
        (Undefined | Null, Undefined | Null) => true,
        (Undefined | Null, _) | (_, Undefined | Null) => false,
        (Num(x), Num(y)) => x == y,
        (Str(x), Str(y)) => x == y,
        (Bool(x), Bool(y)) => x == y,
        (Num(x), Str(s)) => *x == number::string_to_number(s),
        (Str(s), Num(y)) => number::string_to_number(s) == *y,
        (Bool(x), _) => loose_eq(&Num(f64::from(u8::from(*x))), b),
        (_, Bool(y)) => loose_eq(a, &Num(f64::from(u8::from(*y)))),
        _ if is_obj(a) && is_obj(b) => false,
        _ if is_obj(a) => loose_eq(&number::to_primitive(a), b),
        _ => loose_eq(a, &number::to_primitive(b)),
    }
}

/// JavaScript's `a < b` (IsLessThan): `None` where the answer is `undefined` (a NaN), which every
/// comparison operator reads as false. Two strings compare by UTF-16 code units.
pub fn js_less(a: &Value, b: &Value) -> Option<bool> {
    let pa = number::to_primitive(a);
    let pb = number::to_primitive(b);
    if let (Value::Str(x), Value::Str(y)) = (&pa, &pb) {
        return Some(x.encode_utf16().lt(y.encode_utf16()));
    }
    let (x, y) = (number::to_number(&pa), number::to_number(&pb));
    if x.is_nan() || y.is_nan() { None } else { Some(x < y) }
}

/// `a < b`, `a > b`, `a <= b`, `a >= b` on any values.
pub fn js_lt(a: &Value, b: &Value) -> bool {
    js_less(a, b) == Some(true)
}
pub fn js_gt(a: &Value, b: &Value) -> bool {
    js_less(b, a) == Some(true)
}
pub fn js_le(a: &Value, b: &Value) -> bool {
    js_less(b, a) == Some(false)
}
pub fn js_ge(a: &Value, b: &Value) -> bool {
    js_less(a, b) == Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn object_is_tells_zeros_apart_and_nan_from_nothing() {
        let (zero, neg, nan) = (Value::Num(0.0), Value::Num(-0.0), Value::Num(f64::NAN));
        assert!(!same_value(&zero, &neg) && same_value_zero(&zero, &neg) && strict_eq(&zero, &neg));
        assert!(same_value(&nan, &Value::Num(-f64::NAN)) && !strict_eq(&nan, &nan));
        let list = Value::array(vec![Value::Num(1.0)]);
        assert!(same_value(&list, &list.clone()) && !same_value(&list, &Value::array(vec![Value::Num(1.0)])));
        assert!(same_value(&Value::from("a"), &Value::from("a")) && !same_value(&Value::Null, &Value::Undefined));
    }
}
