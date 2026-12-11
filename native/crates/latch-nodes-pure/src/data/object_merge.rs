//! `object-merge`: src/renderer/registry/data/object-merge/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::{Map, object};

#[derive(Default)]
pub struct ObjectMerge;

impl Node for ObjectMerge {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut result = Map::new();
        for id in ["a", "b"] {
            // `{ ...objA, ...objB }` over plain objects; anything else counts as `{}`.
            if let Value::Object(m) = ctx.input(id) {
                for (k, v) in m.iter() {
                    object::set(&mut result, k.clone(), v.clone());
                }
            }
        }
        Ok(outputs([("result", Value::object(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectMerge>("object-merge")];
