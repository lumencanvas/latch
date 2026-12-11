//! `object-set`: src/renderer/registry/data/object-set/node.ts

use super::path_helpers::set_by_path;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Map;
use latch_value::Value;

#[derive(Default)]
pub struct ObjectSet;

impl Node for ObjectSet {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let obj = match ctx.input("object") {
            v if v.is_nullish() => Value::object(Map::new()),
            v => v.clone(),
        };
        let path = match ctx.input("path") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control_or("defaultPath", Value::from("")),
        };
        // `if (!path)`: an empty path, or 0 or NaN from a wire, leaves the object as it is.
        if !path.truthy() {
            return Ok(outputs([("result", obj)]));
        }
        let result = set_by_path(&obj, &path, ctx.input("value").clone())?;
        Ok(outputs([("result", result)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectSet>("object-set")];
