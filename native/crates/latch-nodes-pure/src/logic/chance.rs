//! `chance`: src/renderer/registry/logic/chance/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_min};

const TRIGGER: f64 = 1.0;

#[derive(Default)]
pub struct Chance;

/// `rollsYes`: does a roll `u` (0–1) come up Yes at probability `p`?
fn rolls_yes(u: f64, p: f64) -> bool {
    u < js_min(1.0, js_max(0.0, if p.is_finite() { p } else { 0.0 }))
}

impl Node for Chance {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let fired = ctx.trig("trigger");
        let mut yes = false;
        if fired {
            let u = ctx.random();
            yes = rolls_yes(u, ctx.num("probability", 0.5));
        }
        let mut out = Outputs::new();
        out.insert("yes".into(), Value::Num(if fired && yes { TRIGGER } else { 0.0 }));
        out.insert("no".into(), Value::Num(if fired && !yes { TRIGGER } else { 0.0 }));
        if fired {
            out.insert("last".into(), Value::Bool(yes));
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Chance>("chance")];
