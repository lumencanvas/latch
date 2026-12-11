//! `select`: src/renderer/registry/logic/select/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::number::{js_max, js_min};

#[derive(Default)]
pub struct Select;

impl Node for Select {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let index = ctx.num("index", 0.0).floor();
        // The fixed four slots, so Index maps to the labelled ports even with gaps.
        let slots = [ctx.input("a"), ctx.input("b"), ctx.input("c"), ctx.input("d")];
        let i = js_max(0.0, js_min(index, 3.0)) as usize;
        Ok(outputs([("result", slots[i].clone())]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Select>("select")];
