//! `step-sequencer`: `stepSequencerExecutor` in packages/engine-ts/src/executors/timing.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, to_number};

pub struct StepSequencer {
    /// -1 is armed: the next clock plays the first step.
    current: f64,
    /// Ping-pong's way.
    direction: f64,
}

impl Default for StepSequencer {
    fn default() -> Self {
        StepSequencer { current: -1.0, direction: 1.0 }
    }
}

impl Node for StepSequencer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let steps = js_max(1.0, js_min(64.0, ctx.num("steps", 8.0).floor()));
        // Compared with `===`, so only text names a mode; anything else plays forward.
        let mode = match ctx.control_or("mode", Value::from("Forward")) {
            Value::Str(s) => s,
            _ => String::new(),
        };
        let values = match ctx.control("stepValues") {
            Value::Array(a) => a.as_slice(),
            _ => &[],
        };
        let reset = ctx.trig("reset");
        let clock = ctx.trig("clock");
        if reset {
            self.current = -1.0;
            self.direction = 1.0;
        }
        // Fewer steps than the playhead: fold it back in.
        if self.current >= steps {
            self.current %= steps;
        }
        if clock {
            if self.current < 0.0 {
                self.current = match mode.as_str() {
                    "Backward" => steps - 1.0,
                    "Random" => (ctx.random() * steps).floor(),
                    _ => 0.0,
                };
                self.direction = 1.0;
            } else {
                match mode.as_str() {
                    "Backward" => self.current = (self.current - 1.0 + steps) % steps,
                    "Ping-Pong" => {
                        if steps != 1.0 {
                            self.current += self.direction;
                            if self.current >= steps - 1.0 {
                                self.current = steps - 1.0;
                                self.direction = -1.0;
                            } else if self.current <= 0.0 {
                                self.current = 0.0;
                                self.direction = 1.0;
                            }
                        }
                    }
                    "Random" => self.current = (ctx.random() * steps).floor(),
                    _ => self.current = (self.current + 1.0) % steps,
                }
            }
        }
        // Armed, it shows the step the next clock will play.
        let shown = if self.current < 0.0 { if mode == "Backward" { steps - 1.0 } else { 0.0 } } else { self.current };
        let raw = to_number(values.get(shown as usize).unwrap_or(&Value::Undefined));
        let step_value = if raw.is_finite() { raw } else { 0.0 };
        Ok(outputs([
            ("gate", Value::Num(if clock && step_value > 0.5 { 1.0 } else { 0.0 })),
            ("value", Value::Num(step_value)),
            ("step", Value::Num(shown + 1.0)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StepSequencer>("step-sequencer")];
