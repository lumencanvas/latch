//! `json-stringify`: src/renderer/registry/data/json-stringify/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::json::{stringify, stringify_with_space};

#[derive(Default)]
pub struct JsonStringify;

impl Node for JsonStringify {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = ctx.input("input");
        if *input == Value::Undefined {
            return Ok(outputs([("output", Value::from(""))]));
        }
        let pretty = ctx.control_or("pretty", Value::Bool(false)).truthy();
        // `JSON.stringify` gives undefined for what it can't write (an opaque value here).
        let text = if pretty { stringify_with_space(input, 2) } else { stringify(input) };
        Ok(outputs([("output", text.map_or(Value::Undefined, Value::Str))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<JsonStringify>("json-stringify")];
