//! `object-has`: src/renderer/registry/data/object-has/node.ts

use super::path_helpers::get_by_path;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct ObjectHas;

impl Node for ObjectHas {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let path = match ctx.input("path") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control_or("defaultPath", Value::from("")),
        };
        let (_, found) = get_by_path(ctx.input("object"), &path);
        Ok(outputs([("result", Value::Num(if found { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ObjectHas>("object-has")];
