//! `spring`: packages/engine-ts/src/executors/spring.ts.

use latch_core::is_high;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

use super::signal::finite_or;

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

pub const NODES: &[Ported] = &[Ported::new::<Spring>("spring")];
