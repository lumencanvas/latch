//! `timer`: `timerExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Timer {
    running: bool,
    start_time: f64,
    paused_at: f64,
}

impl Node for Timer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let start = ctx.trig("start");
        let stop = ctx.trig("stop");
        let reset = ctx.trig("reset");
        let now = ctx.total_time * 1000.0;
        if reset {
            self.running = false;
            self.start_time = now;
            self.paused_at = 0.0;
        } else if start && !self.running {
            self.running = true;
            self.start_time = now - self.paused_at;
        } else if stop && self.running {
            self.running = false;
            self.paused_at = now - self.start_time;
        }
        let elapsed = if self.running { (now - self.start_time) / 1000.0 } else { self.paused_at / 1000.0 };
        Ok(outputs([("elapsed", Value::Num(elapsed)), ("running", Value::Num(if self.running { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Timer>("timer")];
