//! Smooth: eases toward its input, `1 - e^(-rate·dt)` of the way each frame.

use latch_node_sdk::{Ctx, Node, Value, json};

#[derive(Default)]
struct Smooth {
    /// Where it is; nothing until the first frame.
    at: Option<f64>,
}

impl Node for Smooth {
    fn run(&mut self, ctx: &mut Ctx) -> Value {
        let to = ctx.num("value", 0.0);
        if ctx.trig("reset") {
            self.at = None;
        }
        let rate = ctx.num("rate", 4.0).max(0.0);
        let at = match self.at {
            None => to,
            Some(at) => at + (to - at) * (1.0 - (-rate * ctx.delta_time).exp()),
        };
        self.at = Some(at);
        json!({ "value": at })
    }
}

latch_node_sdk::export_node!(Smooth);
