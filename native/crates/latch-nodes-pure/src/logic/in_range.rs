//! `in-range`: src/renderer/registry/logic/in-range/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

#[derive(Default)]
pub struct InRange;

impl Node for InRange {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", f64::NAN);
        let a = ctx.num("min", 0.0);
        let b = ctx.num("max", 1.0);
        let lo = js_min(a, b);
        let hi = js_max(a, b);
        let inclusive = ctx.control_or("inclusive", Value::Bool(true)).truthy();
        let result = if inclusive { value >= lo && value <= hi } else { value > lo && value < hi };
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<InRange>("in-range")];
