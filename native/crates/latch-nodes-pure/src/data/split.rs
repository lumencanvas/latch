//! `split`: src/renderer/registry/data/split/node.ts

use super::sequence::same_list;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

const TRIGGER: f64 = 1.0;

pub struct Split {
    list: Option<std::sync::Arc<Vec<Value>>>,
    /// The next index to hand out.
    next: usize,
    item: Value,
    index: f64,
}

impl Default for Split {
    fn default() -> Self {
        Split { list: None, next: 0, item: Value::Undefined, index: -1.0 }
    }
}

impl Node for Split {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let list = match ctx.input("array") {
            Value::Array(a) => a.clone(),
            v if v.is_nullish() => Vec::new().into(),
            v => vec![v.clone()].into(),
        };
        let new_list = !same_list(Some(list.as_slice()), self.list.as_ref().map(|l| l.as_slice()));
        if new_list {
            self.next = 0; // a new list starts over
        }
        if ctx.trig("reset") {
            self.next = 0;
        }
        let advance = if ctx.inputs.contains_key("next") { ctx.trig("next") } else { true };
        let (mut fired, mut done) = (false, false);
        if advance && !list.is_empty() {
            if self.next >= list.len() && ctx.bool("loop", false) {
                self.next = 0;
            }
            if self.next < list.len() {
                self.item = list[self.next].clone();
                self.index = self.next as f64;
                self.next += 1;
                fired = true;
                done = self.next >= list.len();
            }
        }
        let count = list.len() as f64;
        if new_list {
            self.list = Some(list);
        }
        Ok(outputs([
            ("item", self.item.clone()),
            ("index", Value::Num(self.index)),
            ("count", Value::Num(count)),
            ("trigger", Value::Num(if fired { TRIGGER } else { 0.0 })),
            ("done", Value::Num(if done { TRIGGER } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Split>("split")];
