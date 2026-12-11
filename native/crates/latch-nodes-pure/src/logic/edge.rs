//! `edge`: src/renderer/registry/logic/edge/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, to_number};

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

#[derive(Default)]
pub struct Edge {
    /// Whether it was high last frame (`edgeState`).
    high: Option<bool>,
}

impl Node for Edge {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `ctx.inputs.get('value') ?? ctx.controls.get('value')`: raw, overrides not consulted.
        let raw = match ctx.input("value") {
            v if !v.is_nullish() => v,
            _ => ctx.control("value"),
        };
        let value = match raw {
            Value::Bool(b) => f64::from(u8::from(*b)),
            v if v.is_nullish() => 0.0,
            v => to_number(v),
        };
        let threshold = ctx.num("threshold", 0.5);
        let hysteresis = js_max(0.0, ctx.num("hysteresis", 0.0));
        let prev = self.high;
        let high = if !value.is_finite() {
            prev.unwrap_or(false)
        } else {
            match prev {
                None => value > threshold, // first frame: where it is, no edge
                Some(true) => value >= threshold - hysteresis,
                Some(false) => value > threshold,
            }
        };
        self.high = Some(high);
        let rising = prev == Some(false) && high;
        let falling = prev == Some(true) && !high;
        let direction = ctx.str("direction", "rising");
        let edge = match direction.as_str() {
            "both" => rising || falling,
            "falling" => falling,
            _ => rising,
        };
        let t = |on: bool| Value::Num(if on { TRIGGER } else { 0.0 });
        Ok(outputs([("edge", t(edge)), ("rising", t(rising)), ("falling", t(falling)), ("high", Value::Bool(high))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Edge>("edge")];
