//! `smooth`: src/renderer/registry/math/smooth/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::{Parity, Ported};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_pow};

#[derive(Default)]
pub struct Smooth {
    /// The previous output (`smoothState`).
    stored: Option<f64>,
}

impl Node for Smooth {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // A non-numeric frame holds the current output instead of snapping toward 0.
        let target = ctx.num("value", self.stored.unwrap_or(0.0));
        let factor = js_max(0.0, js_min(1.0, ctx.num("factor", 0.1)));
        let prev = self.stored.unwrap_or(target);
        // Frame-rate-independent: `factor` is the per-frame blend at 60 fps.
        let alpha = 1.0 - js_pow(1.0 - factor, js_max(0.0, ctx.delta_time) * 60.0);
        let smoothed = prev + (target - prev) * alpha;
        self.stored = Some(if smoothed.is_finite() { smoothed } else { target });
        Ok(outputs([("result", Value::Num(smoothed))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Smooth>("smooth").parity(Parity::Ulps(4))];
