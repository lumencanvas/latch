//! `counter`: `counterExecutor` in packages/engine-ts/src/executors/code.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, parse_float, to_number};
use latch_value::{Value, strict_eq};

pub struct Counter {
    count: Option<f64>,
    last_inc: bool,
    last_dec: bool,
    last_reset: bool,
    last_set: Value,
}

impl Default for Counter {
    fn default() -> Self {
        Counter { count: None, last_inc: false, last_dec: false, last_reset: false, last_set: Value::Undefined }
    }
}

/// A trigger input that takes several wires arrives as a list: it fires when any of them does.
fn any_fired(v: &Value) -> bool {
    match v {
        Value::Array(a) => a.iter().any(Value::truthy),
        v => v.truthy(),
    }
}

/// `typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : otherwise`
fn number_or_text(v: &Value) -> Option<f64> {
    match v {
        Value::Num(n) => Some(*n),
        Value::Str(s) => Some(parse_float(s)),
        _ => None,
    }
}

impl Node for Counter {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let increment = any_fired(ctx.input("increment"));
        let decrement = any_fired(ctx.input("decrement"));
        let reset = any_fired(ctx.input("reset"));
        let set_raw = ctx.input("set");

        // `Math.min`/`Math.max` coerce the raw controls; bad ones fall back.
        let a = to_number(&ctx.control_or("min", Value::Num(0.0)));
        let b = to_number(&ctx.control_or("max", Value::Num(100.0)));
        let min = if js_min(a, b).is_finite() { js_min(a, b) } else { 0.0 };
        let max = if js_max(a, b).is_finite() { js_max(a, b) } else { 100.0 };
        // A wired Step outranks the control; `Number.isFinite` doesn't coerce, so only a finite
        // number counts.
        let raw_step = match number_or_text(ctx.input("step")) {
            Some(n) => Value::Num(n),
            None => ctx.control_or("step", Value::Num(1.0)),
        };
        let step = match raw_step {
            Value::Num(n) if n.is_finite() => n,
            _ => 1.0,
        };
        let wrap = ctx.control_or("wrap", Value::Bool(false)).truthy();
        let bound = |c: f64| {
            if c > max {
                if wrap { min } else { max }
            } else if c < min {
                if wrap { max } else { min }
            } else {
                c
            }
        };

        let mut count = self.count.unwrap_or(min);
        if reset && !self.last_reset {
            count = min;
        }
        // Set takes effect when it changes, so a held value doesn't pin the count.
        let set_num = number_or_text(set_raw).unwrap_or(f64::NAN);
        if *set_raw != Value::Undefined && !strict_eq(set_raw, &self.last_set) && set_num.is_finite() {
            count = js_min(max, js_max(min, set_num));
        }
        self.last_set = set_raw.clone();
        if increment && !self.last_inc {
            count = bound(count + step);
        }
        if decrement && !self.last_dec {
            count = bound(count - step);
        }
        self.count = Some(count);
        self.last_inc = increment;
        self.last_dec = decrement;
        self.last_reset = reset;

        Ok(outputs([
            ("count", Value::Num(count)),
            ("normalized", Value::Num(if max > min { (count - min) / (max - min) } else { 0.0 })),
            ("atMin", Value::Bool(count <= min)),
            ("atMax", Value::Bool(count >= max)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Counter>("counter")];
