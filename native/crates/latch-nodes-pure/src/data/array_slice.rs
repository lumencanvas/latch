//! `array-slice`: src/renderer/registry/data/array-slice/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr::relative_index;

#[derive(Default)]
pub struct ArraySlice;

impl Node for ArraySlice {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let start = ctx.num("start", 0.0).trunc();
        let end = ctx.num("end", -1.0).trunc();
        let Value::Array(items) = ctx.input("array") else {
            return Ok(outputs([("result", Value::array(Vec::new()))]));
        };
        // End -1 means "through the last element"; other negatives follow JS slice.
        let from = relative_index(start, items.len());
        let to = if end == -1.0 { items.len() } else { relative_index(end, items.len()) };
        let result = if from < to { items[from..to].to_vec() } else { Vec::new() };
        Ok(outputs([("result", Value::array(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArraySlice>("array-slice")];
