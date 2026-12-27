//! `delay`: `delayExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::is_high;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};
use std::collections::VecDeque;

/// A backstop, not a design limit (~5.5 min at 60 fps).
const DELAY_MAX_QUEUE: usize = 20000;

pub struct Delay {
    /// Every frame's input (silence too) and when it comes due, in ms.
    queue: VecDeque<(Value, f64)>,
    last_output: Value,
}

impl Default for Delay {
    fn default() -> Self {
        Delay { queue: VecDeque::new(), last_output: Value::Undefined }
    }
}

impl Node for Delay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let delay_ms = js_min(10000.0, js_max(0.0, ctx.num("delay", 500.0)));
        let now = ctx.total_time * 1000.0;
        self.queue.push_back((ctx.input("value").clone(), now + delay_ms));
        if self.queue.len() > DELAY_MAX_QUEUE {
            self.queue.pop_front();
        }
        // Release what is due: the last defined value, stopping at a pulse that a low value
        // would follow so the pulse gets its own frame.
        let (mut released, mut out) = (false, Value::Undefined);
        while self.queue.front().is_some_and(|(_, at)| *at <= now) {
            if released && is_high(&out) {
                let next = &self.queue[0].0;
                if *next != Value::Undefined && !is_high(next) {
                    break;
                }
            }
            let (v, _) = self.queue.pop_front().expect("checked");
            released = true;
            if v != Value::Undefined {
                out = v;
            }
        }
        if released {
            self.last_output = out;
        }
        Ok(outputs([("value", self.last_output.clone())]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Delay>("delay")];
