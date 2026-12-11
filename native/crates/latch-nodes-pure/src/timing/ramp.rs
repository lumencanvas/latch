//! `ramp`: src/renderer/registry/timing/ramp/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

struct State {
    /// 0–1 through the cycle (or the one-shot).
    phase: f64,
    running: bool,
    once: bool,
    auto_started: bool,
}

#[derive(Default)]
pub struct Ramp {
    state: Option<State>,
}

impl Node for Ramp {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let once = ctx.str("mode", "loop") == "once";
        // A change of mode starts over.
        if self.state.as_ref().is_none_or(|s| s.once != once) {
            self.state = Some(State { phase: 0.0, running: !once, once, auto_started: false });
        }
        let s = self.state.as_mut().expect("set");
        let dt = js_max(0.0, ctx.delta_time);
        let mut wrap = false;
        if ctx.trig("reset") {
            s.phase = 0.0;
            s.running = !once;
        }
        let start = ctx.trig("start") || (once && !s.auto_started && ctx.bool("autoStart", false));
        s.auto_started = true;
        if start {
            s.phase = 0.0;
            s.running = true;
        } else if !once {
            let next = s.phase + dt * ctx.num("rate", 1.0);
            wrap = !(0.0..1.0).contains(&next);
            s.phase = next - next.floor();
        } else if s.running {
            let duration = ctx.num("duration", 1.0);
            s.phase = if duration > 0.0 { js_min(1.0, s.phase + dt / duration) } else { 1.0 };
            if s.phase >= 1.0 {
                s.running = false;
                wrap = true;
            }
        }
        let from = ctx.num("from", 0.0);
        let to = ctx.num("to", 1.0);
        Ok(outputs([
            ("value", Value::Num(from + (to - from) * s.phase)),
            ("phase", Value::Num(s.phase)),
            ("wrap", Value::Num(if wrap { 1.0 } else { 0.0 })),
            ("running", Value::Bool(s.running)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Ramp>("ramp")];
