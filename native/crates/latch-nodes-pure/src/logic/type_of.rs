//! `type-of`: packages/engine-ts/src/executors/utility.ts (typeOfExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct TypeOf;

impl Node for TypeOf {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let ty = match ctx.input("value") {
            Value::Null => "null",
            Value::Undefined => "undefined",
            Value::Array(_) => "array",
            v => v.type_of(),
        };
        Ok(outputs([("type", Value::from(ty))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<TypeOf>("type-of")];
