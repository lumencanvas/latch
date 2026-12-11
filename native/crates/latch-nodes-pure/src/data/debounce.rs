//! `debounce`: src/renderer/registry/data/debounce/node.ts. A value passes once it has stopped
//! changing for the Delay; until then the last settled value holds and Pending is 1.

use super::value_helpers::same_value;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::js_max;

#[derive(Default)]
pub struct Debounce {
    /// Made on the first run, which starts the clock (`lastChange: now`).
    st: Option<State>,
}

struct State {
    pending: Value,
    last_change: f64,
    settled: Value,
    has_pending: bool,
}

impl Node for Debounce {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        let delay = js_max(0.0, ctx.num("delay", 300.0));
        let now = ctx.total_time * 1000.0;
        let st = self.st.get_or_insert_with(|| State {
            pending: Value::Undefined,
            last_change: now,
            settled: Value::Undefined,
            has_pending: false,
        });
        let reference = if st.has_pending { &st.pending } else { &st.settled };
        if !same_value(&value, reference) {
            st.pending = value;
            st.last_change = now;
            st.has_pending = true;
        }
        if st.has_pending && now - st.last_change >= delay {
            st.settled = st.pending.clone();
            st.has_pending = false;
        }
        Ok(outputs([("result", st.settled.clone()), ("pending", Value::Num(if st.has_pending { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Debounce>("debounce")];
