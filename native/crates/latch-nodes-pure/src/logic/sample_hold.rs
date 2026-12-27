//! `sample-hold`: src/renderer/registry/logic/sample-hold/node.ts (executor in
//! packages/engine-ts/src/executors/utility.ts `sampleHoldExecutor`)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct SampleHold {
    /// The held value (`sampleHoldValue`); `None` until the first sample.
    held: Option<Value>,
}

impl Node for SampleHold {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        // Samples on the rising edge only. The edge is read first, so it updates every frame.
        if ctx.rising_edge("trigger", ctx.input("trigger")) && *value != Value::Undefined {
            self.held = Some(value.clone());
        }
        Ok(outputs([("result", self.held.clone().unwrap_or(Value::Undefined))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<SampleHold>("sample-hold")];
