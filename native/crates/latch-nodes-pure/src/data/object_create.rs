//! `object-create`: src/renderer/registry/data/object-create/node.ts

use super::path_helpers::FORBIDDEN_KEYS;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::js_trim;
use latch_value::{Map, object};

#[derive(Default)]
pub struct ObjectCreate;

impl Node for ObjectCreate {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut result = Map::new();
        for i in 1..=3 {
            let key = js_trim(&ctx.str(&format!("key{i}"), "")).to_owned();
            let value = ctx.input(&format!("value{i}"));
            // Unset pairs and prototype-polluting keys are skipped.
            if key.is_empty() || *value == Value::Undefined || FORBIDDEN_KEYS.contains(&key.as_str()) {
                continue;
            }
            object::set(&mut result, key, value.clone());
        }
        Ok(outputs([("result", Value::object(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectCreate>("object-create")];
