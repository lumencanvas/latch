//! `changed`: src/renderer/registry/logic/changed/node.ts

use crate::data::value_helpers::same_value;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct Changed {
    /// The last value passed on (`changedPrev`); `Some(undefined)` once one was seen.
    prev: Option<Value>,
}

impl Node for Changed {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        let threshold = ctx.num("threshold", 0.0);
        // Deadband: measured from the last value passed on, so a slow drift still adds up.
        if let (Value::Num(v), Some(Value::Num(p))) = (&value, &self.prev) {
            if threshold > 0.0 && v.is_finite() {
                let moved = (v - p).abs() >= threshold;
                if moved {
                    self.prev = Some(value.clone());
                }
                return Ok(outputs([
                    ("result", if moved { value } else { Value::Undefined }),
                    ("changed", Value::Num(if moved { 1.0 } else { 0.0 })),
                ]));
            }
        }
        let has_changed = match &self.prev {
            None => value != Value::Undefined,
            Some(p) => !same_value(&value, p),
        };
        self.prev = Some(value.clone());
        Ok(outputs([
            ("result", if has_changed { value } else { Value::Undefined }),
            ("changed", Value::Num(if has_changed { 1.0 } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Changed>("changed")];
