//! `interval`: `intervalExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::js_max;

#[derive(Default)]
pub struct Interval {
    last_fire: Option<f64>,
}

impl Node for Interval {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let interval_ms = js_max(1.0, ctx.num("interval", 1000.0));
        if !ctx.bool("enabled", true) {
            // Re-enabling starts a fresh period.
            self.last_fire = None;
            return Ok(Outputs::new());
        }
        let now = ctx.total_time * 1000.0;
        let last = self.last_fire.get_or_insert(now);
        if now - *last >= interval_ms {
            // On the schedule, not the frame; after a long stall, resync rather than burst.
            *last += interval_ms;
            if now - *last >= interval_ms {
                *last = now;
            }
            return Ok(outputs([("trigger", Value::Num(1.0))]));
        }
        Ok(Outputs::new())
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Interval>("interval")];
