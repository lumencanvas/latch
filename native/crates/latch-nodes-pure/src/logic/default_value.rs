//! `default-value`: packages/engine-ts/src/executors/utility.ts (defaultValueExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::json;

#[derive(Default)]
pub struct DefaultValue;

impl Node for DefaultValue {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let default_val = ctx.control_or("default", Value::from(""));
        let treat_empty_as_null = ctx.control_or("treatEmptyAsNull", Value::Bool(true)).truthy();
        let is_empty = treat_empty_as_null
            && (matches!(value, Value::Str(s) if s.is_empty()) || matches!(value, Value::Array(a) if a.is_empty()));
        if value.is_nullish() || is_empty {
            // The default as JSON when it parses, else as it is.
            return Ok(outputs([("result", json::parse_value(&default_val).unwrap_or(default_val))]));
        }
        Ok(outputs([("result", value.clone())]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<DefaultValue>("default-value")];
