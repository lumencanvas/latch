//! A store value or a parameter, read as what three.c takes.

use latch_core::three::Item;
use latch_three::sys::*;
use latch_value::Value;
use latch_value::number::to_number;

pub(super) fn num(v: &Value, default: f64) -> f64 {
    match v {
        Value::Undefined => default,
        v => to_number(v),
    }
}

pub(super) fn f(v: &Value, default: f64) -> f32 {
    num(v, default) as f32
}

pub(super) fn flag(v: &Value, default: bool) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Undefined => default,
        v => v.truthy(),
    }
}

/// A stored vector's components (`position`, a colour).
pub(super) fn comps(v: &Value) -> Vec<f64> {
    match v {
        Value::Array(xs) => xs.iter().map(to_number).collect(),
        Value::F32(xs) => xs.iter().map(|x| f64::from(*x)).collect(),
        _ => Vec::new(),
    }
}

pub(super) fn rgb(v: &Value) -> Option<t3_color> {
    let c = match v {
        // `{ kind: 'Color', rgb }`, as a scene's background is held.
        Value::Object(m) => comps(m.get("rgb")?),
        v => comps(v),
    };
    (c.len() == 3).then(|| t3_color { r: c[0] as f32, g: c[1] as f32, b: c[2] as f32 })
}

/// A long array's numbers as floats: the kept buffer, or the numbers a description wrote out.
pub(super) fn floats(v: &Value) -> Option<Vec<f32>> {
    match v {
        Value::F32(xs) => Some(xs.to_vec()),
        Value::Array(xs) => xs.iter().map(|x| x.as_num().map(|n| n as f32)).collect(),
        Value::Object(m) => m.get("array").and_then(floats),
        _ => None,
    }
}

/// `parameters[name]`, or three's default for it.
pub(super) fn param(item: &Item, name: &str, default: f64) -> f64 {
    match item.get("parameters") {
        Value::Object(p) => num(p.get(name).unwrap_or(&Value::Undefined), default),
        _ => default,
    }
}

/// A segment count as three's generators take one (`Math.floor`), at least `min`.
pub(super) fn segs(item: &Item, name: &str, default: f64, min: f64) -> i32 {
    param(item, name, default).floor().max(min) as i32
}

/// A stored matrix's sixteen numbers, or the identity.
pub(super) fn mat4(v: &Value) -> t3_mat4 {
    let mut out = t3_mat4::default();
    let m = comps(v);
    for i in 0..16 {
        out.e[i] = if m.len() == 16 { m[i] as f32 } else { f32::from(u8::from(i % 5 == 0)) };
    }
    out
}
