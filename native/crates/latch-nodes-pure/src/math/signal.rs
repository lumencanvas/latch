//! The stateful signal executors: src/renderer/engine/executors/signal.ts (slew limiter,
//! derivative, integral, tween to target) and spring.ts.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_trim, string_to_number};
use latch_value::{Value, is_high, math};

/// Cap dt so a long frame can't blow up a rate (`MAX_DT` in signal.ts).
const MAX_DT: f64 = 1.0 / 15.0;

fn clamp_dt(dt: f64) -> f64 {
    js_min(js_max(dt, 0.0), MAX_DT)
}

/// `finiteOr`: a wire value as a finite number, else `fallback`. Strings must be a whole numeric
/// literal (`Number(v)`), and blank ones don't count.
pub fn finite_or(v: &Value, fallback: f64) -> f64 {
    let n = match v {
        Value::Num(n) => *n,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Str(s) if !js_trim(s).is_empty() => string_to_number(s),
        _ => f64::NAN,
    };
    if n.is_finite() { n } else { fallback }
}

/// `a ?? b` over raw values.
fn either<'v>(a: &'v Value, b: &'v Value) -> &'v Value {
    if a.is_nullish() { b } else { a }
}

/// `SignalState`: one per node here (TypeScript keys one map by node id for all four types).
#[derive(Clone, Copy)]
struct SignalState {
    current: f64,
    last: f64,
    has_last: bool,
    sum: f64,
}

fn get_state(state: &mut Option<SignalState>, init: f64) -> &mut SignalState {
    state.get_or_insert(SignalState { current: init, last: init, has_last: false, sum: 0.0 })
}

#[derive(Default)]
pub struct SlewLimiter(Option<SignalState>);

impl Node for SlewLimiter {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let prev = self.0.map_or(0.0, |s| s.current);
        let target = finite_or(either(ctx.input("value"), ctx.input("target")), prev);
        let rise = js_max(0.0, finite_or(ctx.control("rise"), 1.0));
        let fall = js_max(0.0, finite_or(ctx.control("fall"), 1.0));
        let dt = clamp_dt(ctx.delta_time);
        let reset = is_high(ctx.input("reset"));
        let state = get_state(&mut self.0, target);
        if !state.current.is_finite() {
            state.current = target;
        }
        if reset {
            state.current = target;
        } else {
            let delta = target - state.current;
            if delta > 0.0 {
                state.current += js_min(delta, rise * dt);
            } else if delta < 0.0 {
                state.current += js_max(delta, -fall * dt);
            }
        }
        Ok(outputs([("value", Value::Num(state.current))]))
    }
}

#[derive(Default)]
pub struct Derivative(Option<SignalState>);

impl Node for Derivative {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = finite_or(ctx.input("value"), self.0.map_or(0.0, |s| s.last));
        let dt = clamp_dt(ctx.delta_time);
        let state = get_state(&mut self.0, value);
        let rate = if state.has_last && dt > 0.0 { (value - state.last) / dt } else { 0.0 };
        state.last = value;
        state.has_last = true;
        Ok(outputs([("derivative", Value::Num(rate))]))
    }
}

#[derive(Default)]
pub struct Integral(Option<SignalState>);

impl Node for Integral {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = finite_or(ctx.input("value"), 0.0);
        let dt = clamp_dt(ctx.delta_time);
        let min = ctx.control("min").as_num();
        let max = ctx.control("max").as_num();
        let reset = is_high(ctx.input("reset"));
        let state = get_state(&mut self.0, 0.0);
        if reset {
            state.sum = 0.0;
        } else {
            state.sum += value * dt;
            if let (Some(min), Some(max)) = (min, max) {
                if max > min {
                    state.sum = js_min(max, js_max(min, state.sum));
                }
            }
        }
        Ok(outputs([("integral", Value::Num(state.sum))]))
    }
}

const TWEEN_EPS: f64 = 0.0001;

#[derive(Default)]
pub struct TweenToTarget(Option<SignalState>);

impl Node for TweenToTarget {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let prev = self.0.map_or(0.0, |s| s.current);
        let target = finite_or(either(ctx.input("target"), ctx.control("target")), prev);
        let speed = js_max(0.0, finite_or(ctx.control("speed"), 5.0));
        let dt = clamp_dt(ctx.delta_time);
        let reset = is_high(ctx.input("reset"));
        let state = get_state(&mut self.0, target);
        if !state.current.is_finite() {
            state.current = target;
        }
        if reset {
            state.current = target;
        } else if speed > 0.0 {
            // 1 - e^(-speed·dt): the fraction of the remaining gap to close this frame.
            state.current += (target - state.current) * (1.0 - math::exp(-speed * dt));
        }
        let arrived = (target - state.current).abs() < TWEEN_EPS;
        if arrived {
            state.current = target;
        }
        Ok(outputs([("value", Value::Num(state.current)), ("arrived", Value::Bool(arrived))]))
    }
}

/// `spring.ts`: damped harmonic oscillator toward a target.
#[derive(Default)]
pub struct Spring(Option<(f64, f64)>);

const SPRING_MAX_DT: f64 = 1.0 / 30.0;
const REST_EPS: f64 = 0.001;

impl Node for Spring {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // A NaN / non-numeric target holds the current position.
        let target = finite_or(ctx.input("target"), self.0.map_or(0.0, |s| s.0));
        let resetting = is_high(ctx.input("reset"));
        let tension = js_max(0.0, finite_or(ctx.control("tension"), 120.0));
        let friction = js_max(0.0, finite_or(ctx.control("friction"), 14.0));
        let mass = js_max(0.01, finite_or(ctx.control("mass"), 1.0));
        let dt = js_min(js_max(ctx.delta_time, 0.0), SPRING_MAX_DT);
        // Start at the target: no lurch on the first frame.
        let (pos, vel) = self.0.get_or_insert((target, 0.0));
        if !pos.is_finite() || !vel.is_finite() {
            *pos = target;
            *vel = 0.0;
        }
        if resetting {
            *pos = target;
            *vel = 0.0;
        } else {
            let accel = (tension * (target - *pos) - friction * *vel) / mass;
            *vel += accel * dt;
            *pos += *vel * dt;
        }
        let at_rest = (target - *pos).abs() < REST_EPS && vel.abs() < REST_EPS;
        if at_rest {
            *pos = target;
            *vel = 0.0;
        }
        Ok(outputs([("value", Value::Num(*pos)), ("velocity", Value::Num(*vel)), ("atRest", Value::Bool(at_rest))]))
    }
}
