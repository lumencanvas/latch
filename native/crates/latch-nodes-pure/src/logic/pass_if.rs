//! `pass-if`: packages/engine-ts/src/executors/utility.ts (passIfExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct PassIf;

impl Node for PassIf {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let condition = ctx.input("condition");
        let mode = ctx.control_or("mode", Value::from("when-true"));
        let name = if let Value::Str(s) = &mode { s.as_str() } else { "" };
        let should_pass = match name {
            "when-true" => condition.truthy(),
            "when-false" => !condition.truthy(),
            "when-not-null" => !value.is_nullish(),
            "when-not-empty" => {
                !value.is_nullish()
                    && !matches!(value, Value::Str(s) if s.is_empty())
                    && !matches!(value, Value::Array(a) if a.is_empty())
            }
            _ => false,
        };
        // Blocked: no outputs at all.
        Ok(if should_pass { outputs([("result", value.clone())]) } else { Outputs::new() })
    }
}

pub const NODES: &[Ported] = &[Ported::new::<PassIf>("pass-if")];
