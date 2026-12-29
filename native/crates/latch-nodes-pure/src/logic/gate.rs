//! `gate`: packages/engine-ts/src/executors/logic.ts (gateExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Gate {
    /// The last value passed while open (`gateLastValue`).
    last: Option<Value>,
}

impl Node for Gate {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value_control = ctx.control("value");
        let value = match ctx.input("value") {
            v if !v.is_nullish() => v.clone(),
            _ if value_control.is_str("") => Value::Undefined,
            _ => value_control.clone(),
        };
        let open = if *ctx.input("gate") != Value::Undefined {
            ctx.bool("gate", false)
        } else {
            ctx.control_or("open", Value::Bool(true)).truthy()
        };
        if open {
            // Open is transparent: the current value, "nothing" included.
            if value != Value::Undefined {
                self.last = Some(value.clone());
            }
            return Ok(outputs([("result", value)]));
        }
        // Closed: hold the last value passed, or block.
        let block = ctx.control("whenClosed").is_str("block");
        Ok(outputs([("result", if block { Value::Undefined } else { self.last.clone().unwrap_or(Value::Undefined) })]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Gate>("gate")];
