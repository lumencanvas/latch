//! `copy-index`: src/renderer/registry/subflows/copy-index/node.ts.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, to_number};

/// `copy-index`: which copy of a Replicator's subflow this is (copy 0 of 1 anywhere else).
#[derive(Default)]
pub struct CopyIndex;

impl Node for CopyIndex {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `Number(x ?? d) || d`
        let num = |v: &Value, d: f64| {
            let n = if v.is_nullish() { d } else { to_number(v) };
            if n.is_nan() || n == 0.0 { if d == 0.0 { 0.0 } else { d } } else { n }
        };
        let index = num(ctx.control("_copyIndex"), 0.0);
        let count = js_max(1.0, num(ctx.control("_copyCount"), 1.0));
        Ok(outputs([
            ("index", Value::Num(index)),
            ("count", Value::Num(count)),
            ("fraction", Value::Num(if count > 1.0 { index / (count - 1.0) } else { 0.0 })),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CopyIndex>("copy-index")];
