//! `is-empty`: packages/engine-ts/src/executors/utility.ts (isEmptyExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct IsEmpty;

impl Node for IsEmpty {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let (empty, ty) = match ctx.input("value") {
            Value::Null => (true, "null"),
            Value::Undefined => (true, "undefined"),
            Value::Str(s) if s.is_empty() => (true, "empty-string"),
            Value::Array(a) if a.is_empty() => (true, "empty-array"),
            _ => (false, "not-empty"),
        };
        Ok(outputs([("result", Value::Num(if empty { 1.0 } else { 0.0 })), ("type", Value::from(ty))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<IsEmpty>("is-empty")];
