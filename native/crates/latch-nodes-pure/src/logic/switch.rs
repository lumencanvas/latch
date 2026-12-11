//! `switch`: src/renderer/registry/logic/switch/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct Switch;

impl Node for Switch {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let condition = ctx.bool("condition", false);
        let pick = |v: &Value, d: f64| if v.is_nullish() { Value::Num(d) } else { v.clone() };
        let true_value = pick(ctx.input("true"), 1.0);
        let false_value = pick(ctx.input("false"), 0.0);
        Ok(outputs([("result", if condition { true_value } else { false_value })]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Switch>("switch")];
