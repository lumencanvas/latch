//! What the bellows timing nodes share: `src/renderer/services/audio/bellowsTheory.ts`'s
//! `getScale`, and the `clamp` each of their `node.ts` files defines alike.
//!
//! The theory is always there natively, so the nodes' "theory module still loading" branches,
//! which only the first frames in a browser take, have no counterpart.

use crate::bellows::scales::{SCALES, Scale};
use crate::bellows::{Entry, lookup};
use latch_core::NodeError;
use latch_value::number::to_js_string;
use latch_value::{Value, js_gt, js_lt};

/// `getScale(theory, root, name)`: a name bellows doesn't have is major (one inherited from
/// `Object.prototype` gets through, and `Scale` throws on it).
///
/// The app caches scales by `${root}|${name}`, which a numeric root and the same digits in a string
/// share: `'0'` (a string with a digit, so a note name, which throws) reads the scale an earlier `0`
/// built, wherever in the process that was. The port builds each scale afresh, as a fresh process
/// does; the vector grid empties the cache before each node so its recordings agree.
pub fn get_scale(root: &Value, name: &Value) -> Result<Scale, NodeError> {
    let key = to_js_string(name);
    let safe = if matches!(lookup(SCALES, &key), Entry::Missing) { "major" } else { key.as_str() };
    Scale::new(root, safe)
}

/// `clamp(v, lo, hi)`: `v < lo ? lo : v > hi ? hi : v`, so `NaN` passes through.
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `clamp` on a control as it stands (`controls.get(id) as number`): compared as JavaScript
/// compares, and returned as it is when neither bound applies, so `'90'` stays a string.
pub fn clamp_value(v: &Value, lo: f64, hi: f64) -> Value {
    if js_lt(v, &Value::Num(lo)) {
        Value::Num(lo)
    } else if js_gt(v, &Value::Num(hi)) {
        Value::Num(hi)
    } else {
        v.clone()
    }
}

/// A trigger output: 1 on the frame, else 0.
pub fn pulse(on: bool) -> Value {
    Value::Num(if on { 1.0 } else { 0.0 })
}

/// A list of numbers as a JavaScript array.
pub fn numbers(v: &[f64]) -> Value {
    Value::array(v.iter().map(|&n| Value::Num(n)).collect())
}
