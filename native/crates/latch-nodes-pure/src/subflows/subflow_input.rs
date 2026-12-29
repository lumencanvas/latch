//! `subflow-input`: src/renderer/registry/subflows/subflow-input/node.ts.

use latch_core::registry::Ported;
use latch_core::subflow_default::subflow_default;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// `subflow-input`: the wire into the instance's port, else the instance's own value for it, else
/// the Default; nothing at all leaves the node it feeds on its own setting.
#[derive(Default)]
pub struct SubflowInput;

impl Node for SubflowInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut wired = ctx.input("value").clone();
        let port_type = ctx.str("portType", "any");
        // A Replicator copy with Split lists on takes its own item of a wired list (an array port
        // wants the whole list).
        if let Value::Num(k) = ctx.control("_spreadIndex")
            && let Value::Array(list) = &wired
            && port_type != "array"
        {
            wired = if list.is_empty() {
                Value::Undefined
            } else {
                let i = k % list.len() as f64;
                if i >= 0.0 && i.fract() == 0.0 { list[i as usize].clone() } else { Value::Undefined }
            };
        }
        let own = ctx.control("_instanceValue");
        let value = if wired != Value::Undefined {
            wired
        } else if *own != Value::Undefined {
            own.clone()
        } else {
            subflow_default(ctx.control("defaultValue"), &port_type)
        };
        Ok(if value == Value::Undefined { Outputs::new() } else { outputs([("value", value)]) })
    }
}

pub const NODES: &[Ported] = &[Ported::new::<SubflowInput>("subflow-input")];
