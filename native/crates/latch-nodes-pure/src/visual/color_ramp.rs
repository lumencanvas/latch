//! `color-ramp`: `colorRampExecutor` in packages/engine-ts/src/nodes/visual/color-ramp.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{to_js_string, to_number};

type Rgb = [f64; 3];

/// `PALETTES`: each named palette's evenly spaced stops.
const PALETTES: &[(&str, &[Rgb])] = &[
    ("viridis", &[[0.27, 0.0, 0.33], [0.23, 0.32, 0.55], [0.13, 0.57, 0.55], [0.37, 0.79, 0.38], [0.99, 0.91, 0.15]]),
    (
        "rainbow",
        &[
            [1.0, 0.0, 0.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 1.0, 1.0],
            [0.0, 0.0, 1.0],
            [1.0, 0.0, 1.0],
            [1.0, 0.0, 0.0],
        ],
    ),
    ("heat", &[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [1.0, 1.0, 1.0]]),
    ("fire", &[[0.0, 0.0, 0.0], [0.5, 0.0, 0.0], [1.0, 0.3, 0.0], [1.0, 0.8, 0.1], [1.0, 1.0, 0.85]]),
    ("ice", &[[0.0, 0.0, 0.1], [0.0, 0.3, 0.8], [0.0, 0.8, 1.0], [0.85, 1.0, 1.0]]),
    ("cool", &[[0.0, 1.0, 1.0], [1.0, 0.0, 1.0]]),
    ("grayscale", &[[0.0, 0.0, 0.0], [1.0, 1.0, 1.0]]),
];

/// `PALETTES[preset]` for a name a plain object inherits a member under (`toString`, `__proto__`…):
/// the member's `length` (a function's parameter count; the prototype has none), which is all
/// `sampleStops` reads before it fails.
const INHERITED: &[(&str, Option<u32>)] = &[
    ("constructor", Some(1)),
    ("__defineGetter__", Some(2)),
    ("__defineSetter__", Some(2)),
    ("hasOwnProperty", Some(1)),
    ("__lookupGetter__", Some(1)),
    ("__lookupSetter__", Some(1)),
    ("isPrototypeOf", Some(1)),
    ("propertyIsEnumerable", Some(1)),
    ("toString", Some(0)),
    ("valueOf", Some(0)),
    ("__proto__", None),
    ("toLocaleString", Some(0)),
];

/// NaN (and anything not a number) is 0.
fn clamp01(v: f64) -> f64 {
    if v > 0.0 { if v < 1.0 { v } else { 1.0 } } else { 0.0 }
}

fn lerp(a: f64, b: f64, f: f64) -> f64 {
    a + (b - a) * f
}

/// `sampleStops(stops, t)`.
fn sample_stops(stops: &[Rgb], t: f64) -> Rgb {
    if stops.len() == 1 {
        return stops[0];
    }
    let x = clamp01(t) * (stops.len() - 1) as f64;
    let i = x.floor().min((stops.len() - 2) as f64);
    let f = x - i;
    let (a, b) = (stops[i as usize], stops[i as usize + 1]);
    [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)]
}

/// `Number(v) || 0`.
fn channel(v: &Value) -> f64 {
    let n = to_number(v);
    if n == 0.0 || n.is_nan() { 0.0 } else { n }
}

/// `toRGB(value, fallback)`: the Color node's `[r, g, b, a]` (or a bare `[r, g, b]`).
fn to_rgb(value: &Value, fallback: Rgb) -> Rgb {
    match value {
        Value::Array(items) if items.len() >= 3 => [channel(&items[0]), channel(&items[1]), channel(&items[2])],
        _ => fallback,
    }
}

#[derive(Default)]
pub struct ColorRamp;

impl Node for ColorRamp {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let t_in = ctx.num("t", 0.0);
        let preset = ctx.control_or("preset", Value::Str("viridis".into()));
        let reverse = ctx.control_or("reverse", Value::Bool(false)).truthy();

        let mut t = clamp01(t_in);
        if reverse {
            t = 1.0 - t;
        }

        let rgb = if preset == Value::Str("custom".into()) {
            let a = to_rgb(ctx.input("colorA"), [0.0, 0.0, 0.0]);
            let b = to_rgb(ctx.input("colorB"), [1.0, 1.0, 1.0]);
            [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
        } else {
            let key = to_js_string(&preset);
            if let Some((_, length)) = INHERITED.iter().find(|(k, _)| *k == key) {
                // `stops[0]` of a function is undefined: returned as the colour when its length
                // is 1, and destructured (V8 names the variable); read for its `[0]` otherwise.
                return Err(NodeError::new(if *length == Some(1) {
                    "rgb is not iterable"
                } else {
                    "Cannot read properties of undefined (reading '0')"
                }));
            }
            let stops = PALETTES.iter().find(|(k, _)| *k == key).unwrap_or(&PALETTES[0]).1;
            sample_stops(stops, t)
        };

        let [r, g, b] = rgb.map(Value::Num);
        Ok(outputs([
            ("color", Value::array(vec![r.clone(), g.clone(), b.clone(), Value::Num(1.0)])),
            ("r", r),
            ("g", g),
            ("b", b),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ColorRamp>("color-ramp")];
