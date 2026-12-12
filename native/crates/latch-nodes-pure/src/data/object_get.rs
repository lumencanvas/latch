//! `object-get`: src/renderer/registry/data/object-get/node.ts

use super::path_helpers::get_by_path;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::json;

#[derive(Default)]
pub struct ObjectGet;

impl Node for ObjectGet {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let path = match ctx.input("path") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control_or("defaultPath", Value::from("")),
        };
        let (value, found) = get_by_path(ctx.input("object"), &path);
        if found {
            return Ok(outputs([("value", value), ("found", Value::Num(1.0))]));
        }
        // The default as JSON when it parses, else as it is.
        let default = ctx.control_or("default", Value::from(""));
        let parsed = json::parse_value(&default).unwrap_or(default);
        Ok(outputs([("value", parsed), ("found", Value::Num(0.0))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectGet>("object-get")];
