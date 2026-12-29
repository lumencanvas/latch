//! `euclidean`: packages/engine-ts/src/nodes/timing/euclidean.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

const MAX_STEPS: f64 = 64.0;

/// `clampInt`: a number floored and clamped, and anything else the fallback, clamped too; but a
/// number that isn't finite gives the fallback as it is (3 pulses of 2 steps).
fn clamp_int(v: &Value, min: f64, max: f64, fallback: f64) -> f64 {
    let n = match v {
        Value::Num(x) => x.floor(),
        _ => fallback.floor(),
    };
    if !n.is_finite() {
        return fallback;
    }
    js_max(min, js_min(max, n))
}

/// Bjorklund's algorithm: `steps` places, `pulses` of them onsets, as evenly as can be, starting
/// on one.
pub fn bjorklund(steps: f64, pulses: f64) -> Vec<u8> {
    let steps = js_max(0.0, steps.floor()) as usize;
    let pulses = js_max(0.0, js_min(steps as f64, pulses.floor())) as usize;
    if steps == 0 {
        return Vec::new();
    }
    if pulses == 0 || pulses == steps {
        return vec![u8::from(pulses == steps); steps];
    }
    let mut a: Vec<Vec<u8>> = vec![vec![1]; pulses];
    let mut b: Vec<Vec<u8>> = vec![vec![0]; steps - pulses];
    while b.len() > 1 {
        let n = a.len().min(b.len());
        let merged: Vec<Vec<u8>> = (0..n).map(|i| [a[i].as_slice(), b[i].as_slice()].concat()).collect();
        let rem_a = a.split_off(n);
        let rem_b = b.split_off(n);
        a = merged;
        b = if rem_a.is_empty() { rem_b } else { rem_a };
    }
    a.into_iter().chain(b).flatten().collect()
}

#[derive(Default)]
pub struct Euclidean {
    /// The rotated pattern for (steps, pulses, rotation).
    cache: Option<((f64, f64, f64), Vec<u8>)>,
    last_step: Option<f64>,
}

impl Node for Euclidean {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let steps = clamp_int(ctx.control("steps"), 1.0, MAX_STEPS, 8.0);
        let pulses = clamp_int(ctx.control("pulses"), 0.0, steps, 3.0);
        let rotation = clamp_int(ctx.control("rotation"), -MAX_STEPS, MAX_STEPS, 0.0);
        let step_in = ctx.num("step", 0.0).floor();

        let key = (steps, pulses, rotation);
        if self.cache.as_ref().is_none_or(|(k, _)| *k != key) {
            let base = bjorklund(steps, pulses);
            // A positive rotation shifts the pattern later.
            let rotated =
                (0..base.len()).map(|i| base[((((i as f64 - rotation) % steps) + steps) % steps) as usize]).collect();
            self.cache = Some((key, rotated));
        }
        let pattern = &self.cache.as_ref().expect("filled").1;
        let idx = ((step_in % steps) + steps) % steps;
        let active = pattern[idx as usize] == 1;
        let fired = active && self.last_step != Some(step_in);
        self.last_step = Some(step_in);
        Ok(outputs([
            ("gate", Value::Bool(active)),
            ("value", Value::Num(if active { 1.0 } else { 0.0 })),
            ("pattern", Value::array(pattern.iter().map(|&p| Value::Num(f64::from(p))).collect())),
            ("pulses", Value::Num(pulses)),
            ("trigger", Value::Num(if fired { 1.0 } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Euclidean>("euclidean")];
