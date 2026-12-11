//! `router`: src/renderer/registry/data/router/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_core::registry::Ported;
use latch_value::number::{js_max, js_min, number_to_string, to_number};

#[derive(Default)]
pub struct Router;

impl Node for Router {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // A NaN or infinite route falls back to the Route control, then 0.
        let ctl = to_number(ctx.control("route"));
        let route = js_max(0.0, js_min(3.0, ctx.num("route", if ctl.is_finite() { ctl } else { 0.0 }).floor()));
        let mut out = Outputs::new();
        out.insert(format!("out{}", number_to_string(route)), ctx.input("value").clone());
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Router>("router")];
