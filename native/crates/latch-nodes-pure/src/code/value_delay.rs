//! `value-delay`: `valueDelayExecutor` in packages/engine-ts/src/executors/code.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use std::collections::VecDeque;

const MAX_DELAY_FRAMES: f64 = 3600.0;

#[derive(Default)]
pub struct ValueDelay {
    buffer: VecDeque<Value>,
}

impl Node for ValueDelay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `Number.isFinite` doesn't coerce: only a finite number sets the delay.
        let frames = match ctx.control_or("frames", Value::Num(1.0)) {
            Value::Num(n) if n.is_finite() => n.floor().clamp(0.0, MAX_DELAY_FRAMES) as usize,
            _ => 1,
        };
        self.buffer.push_back(ctx.input("input").clone());
        while self.buffer.len() > frames + 1 {
            self.buffer.pop_front();
        }
        // Nothing until the line has filled.
        let delayed = if self.buffer.len() > frames { self.buffer[0].clone() } else { Value::Undefined };
        Ok(outputs([("output", delayed)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ValueDelay>("value-delay")];
