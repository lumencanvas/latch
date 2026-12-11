//! `array-push`: src/renderer/registry/data/array-push/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct ArrayPush;

impl Node for ArrayPush {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut arr = if let Value::Array(items) = ctx.input("array") { items.to_vec() } else { Vec::new() };
        let value = ctx.input("value");
        let at_start = ctx.control_or("position", Value::from("end")).is_str("start");
        if *value != Value::Undefined {
            if at_start { arr.insert(0, value.clone()) } else { arr.push(value.clone()) }
        }
        Ok(outputs([("result", Value::array(arr))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayPush>("array-push")];
