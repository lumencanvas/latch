//! `join`: src/renderer/registry/data/join/node.ts

use super::sequence::{Seen, item_arrived};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_round};

const TRIGGER: f64 = 1.0;

#[derive(Default)]
pub struct Join {
    items: Vec<Value>,
    /// The last finished list: one array, the same reference every frame until the next.
    result: Option<Value>,
    seen: Seen,
}

impl Node for Join {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if ctx.trig("reset") {
            self.items.clear();
        }
        if item_arrived(ctx, &mut self.seen) {
            self.items.push(ctx.input("item").clone());
        }
        let count = js_max(0.0, js_round(ctx.num("count", 0.0)));
        // Finish's edge is read only when the count isn't reached, as JavaScript's `||` does.
        let done = (count > 0.0 && self.items.len() as f64 >= count) || (ctx.trig("flush") && !self.items.is_empty());
        if done {
            self.result = Some(Value::array(std::mem::take(&mut self.items)));
        }
        Ok(outputs([
            ("array", self.result.get_or_insert_with(|| Value::array(Vec::new())).clone()),
            ("done", Value::Num(if done { TRIGGER } else { 0.0 })),
            ("collected", Value::Num(self.items.len() as f64)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Join>("join")];
