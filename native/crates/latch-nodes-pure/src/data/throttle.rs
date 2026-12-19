//! `throttle`: src/renderer/registry/data/throttle/node.ts. A change passes at once when the
//! Interval has passed since the last one that did (leading edge); one inside it waits and passes
//! when the window opens (trailing edge). A pulse falling back to low passes at once.

use super::value_helpers::same_value;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::js_max;

pub struct Throttle {
    last_emit: f64,
    out: Value,
    last_in: Value,
    pending: bool,
    pending_value: Value,
}

impl Default for Throttle {
    fn default() -> Self {
        Throttle {
            last_emit: f64::NEG_INFINITY,
            out: Value::Undefined,
            last_in: Value::Undefined,
            pending: false,
            pending_value: Value::Undefined,
        }
    }
}

/// `isLow`: undefined, null, false or 0.
fn is_low(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null | Value::Bool(false)) || matches!(v, Value::Num(n) if *n == 0.0)
}

impl Node for Throttle {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        let interval = js_max(0.0, ctx.num("interval", 100.0));
        let now = ctx.total_time * 1000.0;

        let changed = !same_value(&value, &self.last_in);
        self.last_in = value.clone();
        let window_open = now - self.last_emit >= interval;

        if changed {
            if window_open {
                self.out = value;
                self.last_emit = now;
                self.pending = false;
            } else if is_low(&value) && !is_low(&self.out) && !self.pending {
                // Falling edge of a pulse: through at once (it doesn't use up the window).
                self.out = value;
            } else {
                self.pending = true;
                self.pending_value = value;
            }
        } else if self.pending && window_open {
            self.out = self.pending_value.clone();
            self.last_emit = now;
            self.pending = false;
        }
        Ok(outputs([("result", self.out.clone())]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Throttle>("throttle")];
