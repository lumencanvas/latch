//! `subflow-output`: src/renderer/registry/subflows/subflow-output/node.ts.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// `subflow-output`: what's wired in leaves the instance's output port.
#[derive(Default)]
pub struct SubflowOutput;

impl Node for SubflowOutput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        Ok(if value == Value::Undefined { Outputs::new() } else { outputs([("value", value)]) })
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<SubflowOutput>("subflow-output").no_outputs("its value leaves through the instance")];
