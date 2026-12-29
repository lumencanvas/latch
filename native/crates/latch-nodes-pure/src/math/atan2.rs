//! `atan2`: src/renderer/registry/math/atan2/node.ts

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::math;
use std::f64::consts::PI;

#[derive(Default)]
pub struct Atan2;

impl Node for Atan2 {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let y = ctx.num("y", 0.0);
        let x = ctx.num("x", 0.0);
        let deg = ctx.control_or("degrees", Value::Bool(false)).truthy();
        Ok(outputs([("result", Value::Num(math::atan2(y, x) * if deg { 180.0 / PI } else { 1.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Atan2>("atan2").parity(Parity::Ulps(4))];
