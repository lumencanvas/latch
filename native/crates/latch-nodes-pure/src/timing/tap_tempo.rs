//! `tap-tempo`: `tapTempoExecutor` in packages/engine-ts/src/executors/signal.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use std::collections::VecDeque;

/// A gap longer than this (s) restarts the tempo.
const TAP_TIMEOUT: f64 = 2.0;
const MAX_TAPS: usize = 6;

#[derive(Default)]
pub struct TapTempo {
    taps: VecDeque<f64>,
    last_high: bool,
    bpm: f64,
}

/// `true`, or a number above 0 (`isReset`, and the tap's `high`).
fn high(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        _ => false,
    }
}

impl Node for TapTempo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.total_time;
        if high(ctx.input("reset")) {
            self.taps.clear();
            self.bpm = 0.0;
        }
        let tap = high(ctx.input("tap"));
        let rising = tap && !self.last_high;
        self.last_high = tap;
        if rising {
            if self.taps.back().is_some_and(|last| now - last > TAP_TIMEOUT) {
                self.taps.clear();
            }
            self.taps.push_back(now);
            if self.taps.len() > MAX_TAPS {
                self.taps.pop_front();
            }
            if self.taps.len() >= 2 {
                let mut sum = 0.0;
                for i in 1..self.taps.len() {
                    sum += self.taps[i] - self.taps[i - 1];
                }
                let avg = sum / (self.taps.len() - 1) as f64;
                self.bpm = if avg > 0.0 { 60.0 / avg } else { 0.0 };
            }
        }
        let period = if self.bpm > 0.0 { 60.0 / self.bpm } else { 0.0 };
        Ok(outputs([
            ("bpm", Value::Num(self.bpm)),
            ("period", Value::Num(period)),
            ("taps", Value::Num(self.taps.len() as f64)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<TapTempo>("tap-tempo")];
