//! `repeat`: src/renderer/registry/timing/repeat/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};

/// Fires are at least this many frames apart, so each is its own pulse.
const MIN_FRAMES: f64 = 2.0;

struct Burst {
    /// Fires still to come.
    remaining: f64,
    index: f64,
    last_fire_ms: f64,
    last_fire_frame: f64,
    /// Done fires the frame after the last trigger.
    done_next: bool,
}

#[derive(Default)]
pub struct Repeat {
    burst: Option<Burst>,
}

impl Node for Repeat {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.performance_now();
        let frame = ctx.frame_count;
        let count = js_max(1.0, js_min(10000.0, js_round(ctx.num("count", 4.0))));
        let spacing = js_max(0.0, ctx.num("spacing", 100.0));
        let frames = ctx.str("unit", "ms") == "frames";
        let (mut fire, mut done) = (false, false);
        if let Some(s) = &mut self.burst
            && s.done_next
        {
            done = true;
            s.done_next = false;
        }
        if ctx.trig("trigger") {
            self.burst = Some(Burst {
                remaining: count,
                index: -1.0,
                last_fire_ms: f64::NEG_INFINITY,
                last_fire_frame: f64::NEG_INFINITY,
                done_next: false,
            });
            done = false;
        }
        // Stop's edge is read only once there is a burst, as JavaScript's `&&` does.
        if let Some(s) = &mut self.burst
            && ctx.trig("stop")
            && s.remaining > 0.0
        {
            s.remaining = 0.0;
            s.done_next = true;
        }
        if let Some(s) = &mut self.burst
            && s.remaining > 0.0
        {
            let since = frame - s.last_fire_frame;
            let due = if frames {
                since >= js_max(MIN_FRAMES, spacing)
            } else {
                since >= MIN_FRAMES && now - s.last_fire_ms >= spacing
            };
            if due {
                fire = true;
                s.index += 1.0;
                s.remaining -= 1.0;
                s.last_fire_ms = now;
                s.last_fire_frame = frame;
                if s.remaining == 0.0 {
                    s.done_next = true;
                }
            }
        }
        let s = self.burst.as_ref();
        Ok(outputs([
            ("trigger", Value::Num(if fire { 1.0 } else { 0.0 })),
            ("index", Value::Num(s.map_or(0.0, |s| js_max(0.0, s.index)))),
            ("done", Value::Num(if done { 1.0 } else { 0.0 })),
            ("active", Value::Bool(s.is_some_and(|s| s.remaining > 0.0 || fire))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Repeat>("repeat")];
