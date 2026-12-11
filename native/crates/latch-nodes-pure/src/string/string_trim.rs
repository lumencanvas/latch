//! `string-trim`: src/renderer/registry/string/string-trim/node.ts

use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr;
use latch_value::number::js_trim;

#[derive(Default)]
pub struct StringTrim;

impl Node for StringTrim {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        let mode = ctx.control_or("mode", Value::from("both"));
        let result = if mode.is_str("start") {
            jsstr::trim_start(&input)
        } else if mode.is_str("end") {
            jsstr::trim_end(&input)
        } else {
            js_trim(&input)
        };
        Ok(outputs([("result", Value::from(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringTrim>("string-trim")];
