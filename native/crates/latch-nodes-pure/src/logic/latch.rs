//! `latch`: packages/engine-ts/src/executors/utility.ts (latchExecutor)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Latch {
    /// `latchState`: the initial-state control as given, then true/false.
    state: Option<Value>,
}

impl Node for Latch {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let initial = ctx.control_or("initialState", Value::Bool(false));
        let state = self.state.get_or_insert(initial);
        // Edge-triggered SR latch: both edges are read every frame; reset wins a tie.
        let set_edge = ctx.rising_edge("set", ctx.input("set"));
        let reset_edge = ctx.rising_edge("reset", ctx.input("reset"));
        if reset_edge {
            *state = Value::Bool(false);
        } else if set_edge {
            *state = Value::Bool(true);
        }
        Ok(outputs([("result", Value::Num(if state.truthy() { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Latch>("latch")];
