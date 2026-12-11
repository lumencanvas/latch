//! `object-keys`: src/renderer/registry/data/object-keys/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ObjectKeys;

impl Node for ObjectKeys {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Plain objects only (arrays and primitives give none). An opaque value's own properties
        // aren't known here.
        let Value::Object(m) = ctx.input("object") else {
            return Ok(outputs([("keys", Value::array(Vec::new())), ("count", Value::Num(0.0))]));
        };
        let list: Vec<Value> = m
            .iter()
            .map(|(k, v)| {
                let _ = (k, v);
                Value::from(k.as_str())
            })
            .collect();
        let count = list.len() as f64;
        Ok(outputs([("keys", Value::array(list)), ("count", Value::Num(count))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectKeys>("object-keys")];
