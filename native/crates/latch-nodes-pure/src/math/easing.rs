//! `easing`: packages/engine-ts/src/nodes/math/easing.ts (registry/math/easing/node.ts)

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::math;
use latch_value::number::{js_max, js_min, js_pow, to_js_string, to_number};
use std::f64::consts::PI;

const C1: f64 = 1.70158;
const C3: f64 = C1 + 1.0;
const C2: f64 = C1 * 1.525;
const C4: f64 = (2.0 * PI) / 3.0;

fn out_bounce(mut t: f64) -> f64 {
    let n1 = 7.5625;
    let d1 = 2.75;
    if t < 1.0 / d1 {
        return n1 * t * t;
    }
    if t < 2.0 / d1 {
        t -= 1.5 / d1;
        return n1 * t * t + 0.75;
    }
    if t < 2.5 / d1 {
        t -= 2.25 / d1;
        return n1 * t * t + 0.9375;
    }
    t -= 2.625 / d1;
    n1 * t * t + 0.984375
}

/// One curve at `t`. `exact` is `t` as a number when the raw value was one: the curves' `t === 0`
/// checks are strict, so a string `"0"` doesn't take them; everything else coerces.
fn curve(name: &str, t: f64, exact: Option<f64>) -> f64 {
    let is = |v: f64| exact == Some(v);
    match name {
        "in-quad" => t * t,
        "out-quad" => 1.0 - (1.0 - t) * (1.0 - t),
        "in-out-quad" => {
            if t < 0.5 {
                2.0 * t * t
            } else {
                1.0 - js_pow(-2.0 * t + 2.0, 2.0) / 2.0
            }
        }
        "in-cubic" => t * t * t,
        "out-cubic" => 1.0 - js_pow(1.0 - t, 3.0),
        "in-out-cubic" => {
            if t < 0.5 {
                4.0 * t * t * t
            } else {
                1.0 - js_pow(-2.0 * t + 2.0, 3.0) / 2.0
            }
        }
        "in-sine" => 1.0 - math::cos((t * PI) / 2.0),
        "out-sine" => math::sin((t * PI) / 2.0),
        "in-out-sine" => -(math::cos(PI * t) - 1.0) / 2.0,
        "in-expo" => {
            if is(0.0) {
                0.0
            } else {
                js_pow(2.0, 10.0 * t - 10.0)
            }
        }
        "out-expo" => {
            if is(1.0) {
                1.0
            } else {
                1.0 - js_pow(2.0, -10.0 * t)
            }
        }
        "in-out-expo" => {
            if is(0.0) {
                0.0
            } else if is(1.0) {
                1.0
            } else if t < 0.5 {
                js_pow(2.0, 20.0 * t - 10.0) / 2.0
            } else {
                (2.0 - js_pow(2.0, -20.0 * t + 10.0)) / 2.0
            }
        }
        "in-back" => C3 * t * t * t - C1 * t * t,
        "out-back" => 1.0 + C3 * js_pow(t - 1.0, 3.0) + C1 * js_pow(t - 1.0, 2.0),
        "in-out-back" => {
            if t < 0.5 {
                (js_pow(2.0 * t, 2.0) * ((C2 + 1.0) * 2.0 * t - C2)) / 2.0
            } else {
                (js_pow(2.0 * t - 2.0, 2.0) * ((C2 + 1.0) * (t * 2.0 - 2.0) + C2) + 2.0) / 2.0
            }
        }
        "in-elastic" => {
            if is(0.0) {
                0.0
            } else if is(1.0) {
                1.0
            } else {
                -js_pow(2.0, 10.0 * t - 10.0) * math::sin((t * 10.0 - 10.75) * C4)
            }
        }
        "out-elastic" => {
            if is(0.0) {
                0.0
            } else if is(1.0) {
                1.0
            } else {
                js_pow(2.0, -10.0 * t) * math::sin((t * 10.0 - 0.75) * C4) + 1.0
            }
        }
        "in-bounce" => 1.0 - out_bounce(1.0 - t),
        "out-bounce" => out_bounce(t),
        _ => t,
    }
}

/// `EASINGS`' keys.
const NAMES: [&str; 20] = [
    "linear",
    "in-quad",
    "out-quad",
    "in-out-quad",
    "in-cubic",
    "out-cubic",
    "in-out-cubic",
    "in-sine",
    "out-sine",
    "in-out-sine",
    "in-expo",
    "out-expo",
    "in-out-expo",
    "in-back",
    "out-back",
    "in-out-back",
    "in-elastic",
    "out-elastic",
    "in-bounce",
    "out-bounce",
];

#[derive(Default)]
pub struct Easing;

impl Node for Easing {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let curve_v = ctx.control_or("curve", Value::from("in-out-cubic"));
        let clamp_input = ctx.control_or("clampInput", Value::Bool(true)).truthy();
        // `(ctx.inputs.get('t') as number) ?? 0`: the raw input.
        let mut t = match ctx.input("t") {
            v if v.is_nullish() => Value::Num(0.0),
            v => v.clone(),
        };
        if clamp_input {
            t = Value::Num(js_max(0.0, js_min(1.0, to_number(&t))));
        }
        // `EASINGS[curve] ?? EASINGS.linear`: looked up by the key's string. (Object.prototype's
        // own keys, `toString` and the like, aren't mirrored: no select offers them.)
        let key = to_js_string(&curve_v);
        let name = NAMES.iter().copied().find(|n| *n == key).unwrap_or("linear");
        if name == "linear" {
            return Ok(outputs([("value", t)]));
        }
        let out = curve(name, to_number(&t), t.as_num());
        Ok(outputs([("value", Value::Num(out))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Easing>("easing").parity(Parity::Ulps(4))];
