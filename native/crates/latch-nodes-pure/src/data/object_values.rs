//! `object-values`: src/renderer/registry/data/object-values/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

#[derive(Default)]
pub struct ObjectValues;

impl Node for ObjectValues {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Plain objects only (arrays and primitives give none). An opaque value's own properties
        // aren't known here.
        let Value::Object(m) = ctx.input("object") else {
            return Ok(outputs([("values", Value::array(Vec::new())), ("count", Value::Num(0.0))]));
        };
        let list: Vec<Value> = m
            .iter()
            .map(|(k, v)| {
                let _ = (k, v);
                v.clone()
            })
            .collect();
        let count = list.len() as f64;
        Ok(outputs([("values", Value::array(list)), ("count", Value::Num(count))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectValues>("object-values")];
