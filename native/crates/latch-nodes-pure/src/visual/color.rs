//! `color`: src/renderer/registry/visual/color/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct Color;

/// `(ctx.inputs.get(id) as number) ?? (ctx.controls.get(id) as number) ?? 1`: whatever is there,
/// unchecked.
fn channel(ctx: &Ctx<'_>, id: &str) -> Value {
    [ctx.input(id), ctx.control(id)].into_iter().find(|v| !v.is_nullish()).cloned().unwrap_or(Value::Num(1.0))
}

impl Node for Color {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let [r, g, b, a] = ["r", "g", "b", "a"].map(|id| channel(ctx, id));
        Ok(outputs([
            ("color", Value::array(vec![r.clone(), g.clone(), b.clone(), a.clone()])),
            ("r", r),
            ("g", g),
            ("b", b),
            ("a", a),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Color>("color")];
