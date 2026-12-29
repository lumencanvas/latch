//! `parse-float`: src/renderer/registry/data/parse-float/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::parse_float;

#[derive(Default)]
pub struct ParseFloat;

impl Node for ParseFloat {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let parsed = parse_float(&ctx.str("value", ""));
        if !parsed.is_finite() {
            let default = ctx.control_or("default", Value::Num(0.0));
            return Ok(outputs([("result", default), ("valid", Value::Num(0.0))]));
        }
        Ok(outputs([("result", Value::Num(parsed)), ("valid", Value::Num(1.0))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ParseFloat>("parse-float")];
