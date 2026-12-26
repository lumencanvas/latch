//! `batch`: src/renderer/registry/data/batch/node.ts

use super::sequence::{Seen, item_arrived};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};

const TRIGGER: f64 = 1.0;

#[derive(Default)]
pub struct Batch {
    items: Vec<Value>,
    /// The last batch sent: one array, the same reference every frame until the next.
    batch: Option<Value>,
    /// Engine time the oldest pending item arrived, for the time limit.
    since: f64,
    seen: Seen,
}

impl Node for Batch {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.total_time;
        if item_arrived(ctx, &mut self.seen) {
            if self.items.is_empty() {
                self.since = now;
            }
            self.items.push(ctx.input("item").clone());
        }
        let size = js_max(0.0, js_round(ctx.num("size", 10.0)));
        let interval = js_max(0.0, ctx.num("interval", 0.0));
        let cap = if size > 0.0 { size - 1.0 } else { f64::INFINITY };
        let overlap = js_max(0.0, js_min(cap, js_round(ctx.num("overlap", 0.0))));
        let pending = self.items.len() as f64;
        let full = size > 0.0 && pending >= size;
        let due = interval > 0.0 && pending > overlap && (now - self.since) * 1000.0 >= interval;
        // Send Now's edge is read only when neither limit is reached, as JavaScript's `||` does.
        let sent = full || due || (ctx.trig("flush") && !self.items.is_empty());
        if sent {
            self.batch = Some(Value::array(self.items.clone()));
            // `slice(-overlap)`: the last `overlap` items, or all of them.
            let keep = if overlap > 0.0 { self.items.len().saturating_sub(overlap as usize) } else { self.items.len() };
            self.items.drain(..keep);
            self.since = now;
        }
        Ok(outputs([
            ("batch", self.batch.get_or_insert_with(|| Value::array(Vec::new())).clone()),
            ("done", Value::Num(if sent { TRIGGER } else { 0.0 })),
            ("pending", Value::Num(self.items.len() as f64)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Batch>("batch")];
