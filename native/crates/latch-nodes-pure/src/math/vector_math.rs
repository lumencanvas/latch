//! `vector-math`: src/renderer/registry/math/vector-math/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct VectorMath;

impl Node for VectorMath {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let ax = ctx.num("ax", 0.0);
        let ay = ctx.num("ay", 0.0);
        let az = ctx.num("az", 0.0);
        let bx = ctx.num("bx", 0.0);
        let by = ctx.num("by", 0.0);
        let bz = ctx.num("bz", 0.0);
        let scalar = ctx.num("scalar", 1.0);
        let operation = ctx.control_or("operation", Value::from("Add"));
        let op = if let Value::Str(s) = &operation { s.as_str() } else { "" };
        let (x, y, z) = match op {
            "Subtract" => (ax - bx, ay - by, az - bz),
            "Cross" => (ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx),
            "Normalize" => {
                let mag = (ax * ax + ay * ay + az * az).sqrt();
                if mag > 0.0 { (ax / mag, ay / mag, az / mag) } else { (0.0, 0.0, 0.0) }
            }
            "Scale" => (ax * scalar, ay * scalar, az * scalar),
            "Lerp" => (ax + (bx - ax) * scalar, ay + (by - ay) * scalar, az + (bz - az) * scalar),
            "Dot" => {
                let dot = ax * bx + ay * by + az * bz;
                (dot, dot, dot)
            }
            _ => (ax + bx, ay + by, az + bz), // 'Add' and anything else
        };
        // Dot is a scalar carried on X/Y/Z alike: its magnitude is |dot|.
        let magnitude = if op == "Dot" { x.abs() } else { (x * x + y * y + z * z).sqrt() };
        Ok(outputs([
            ("x", Value::Num(x)),
            ("y", Value::Num(y)),
            ("z", Value::Num(z)),
            ("magnitude", Value::Num(magnitude)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<VectorMath>("vector-math")];
