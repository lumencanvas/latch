//! `string-length`: src/renderer/registry/string/string-length/node.ts

use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr::code_points;

#[derive(Default)]
pub struct StringLength;

impl Node for StringLength {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // Characters (code points): an emoji is 1, not 2 UTF-16 units.
        Ok(outputs([
            ("length", Value::Num(code_points(&input) as f64)),
            ("isEmpty", Value::Num(if input.is_empty() { 1.0 } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringLength>("string-length")];
