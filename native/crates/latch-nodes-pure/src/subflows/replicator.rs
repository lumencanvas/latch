//! `replicator`: src/renderer/registry/subflows/replicator/node.ts.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{to_js_string, to_number};

use super::expand_error;

/// `replicator`: each output port as a list of what every copy gave, in copy order (inputs
/// `port#k`, wired by the expansion). Its ports are `_dynamicOutputs`, as saved; anything there
/// that isn't a list of ports gives no outputs (JavaScript would throw, or key them oddly).
#[derive(Default)]
pub struct Replicator;

impl Node for Replicator {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if let Some(why) = expand_error(ctx) {
            return Ok(outputs([("_error", Value::Str(why))]));
        }
        // `Number(_copies) || 0`
        let count = to_number(ctx.control("_copies"));
        let count = if count.is_nan() { 0.0 } else { count };
        let mut out = Outputs::new();
        if let Value::Array(ports) = ctx.control("_dynamicOutputs") {
            for port in ports.iter() {
                let Value::Object(p) = port else { continue };
                let id = p.get("id").map_or_else(|| "undefined".to_owned(), to_js_string);
                let mut list = Vec::new();
                let mut k = 0.0;
                while k < count {
                    list.push(ctx.input(&format!("{id}#{}", latch_value::number::number_to_string(k))).clone());
                    k += 1.0;
                }
                out.insert(id, Value::array(list));
            }
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Replicator>("replicator").no_outputs("its ports come from its subflow")];
