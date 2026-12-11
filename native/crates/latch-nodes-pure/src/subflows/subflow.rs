//! `subflow`: src/renderer/registry/subflows/subflow/node.ts.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;

use super::expand_error;

/// `subflow`: it runs as itself only when it couldn't be expanded, and says why.
#[derive(Default)]
pub struct Subflow;

impl Node for Subflow {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let why = expand_error(ctx).unwrap_or_else(|| "This subflow could not run".into());
        Ok(outputs([("_error", Value::Str(why))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Subflow>("subflow").no_outputs("its ports come from its subflow")];
