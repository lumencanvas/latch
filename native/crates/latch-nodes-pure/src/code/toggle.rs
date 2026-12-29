//! `toggle`: `toggleExecutor` in packages/engine-ts/src/executors/code.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Toggle {
    /// The first frame takes the Initial control as it is (any value); a toggle makes it a boolean.
    state: Option<Value>,
    last_trigger: bool,
    last_set: bool,
    last_reset: bool,
}

impl Node for Toggle {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let trigger = ctx.input("trigger").truthy();
        let set = ctx.input("set").truthy();
        let reset = ctx.input("reset").truthy();
        let mut state = match self.state.take() {
            Some(s) => s,
            None => ctx.control_or("initial", Value::Bool(false)),
        };
        if trigger && !self.last_trigger {
            state = Value::Bool(!state.truthy());
        }
        if set && !self.last_set {
            state = Value::Bool(true);
        }
        if reset && !self.last_reset {
            state = Value::Bool(false);
        }
        self.last_trigger = trigger;
        self.last_set = set;
        self.last_reset = reset;
        let on = state.truthy();
        self.state = Some(state.clone());
        Ok(outputs([
            ("value", state),
            ("inverted", Value::Bool(!on)),
            ("number", Value::Num(if on { 1.0 } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Toggle>("toggle")];
