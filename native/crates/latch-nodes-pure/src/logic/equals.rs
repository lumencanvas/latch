//! `equals`: src/renderer/registry/logic/equals/node.ts

use crate::data::value_helpers::{parse_loose_json, same_value};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::loose_eq;

#[derive(Default)]
pub struct Equals;

impl Node for Equals {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // A typed side is JSON-parsed only when the other side is a wired non-string (a wired 5
        // matches a typed "5"); against a wired string, or another typed value, it stays text.
        let wa = ctx.input("a");
        let wb = ctx.input("b");
        let typed = |raw: &Value, other: &Value| {
            if *other != Value::Undefined && !matches!(other, Value::Str(_)) {
                parse_loose_json(raw)
            } else if raw.is_nullish() {
                Value::from("")
            } else {
                raw.clone()
            }
        };
        let a = if wa.is_nullish() { typed(ctx.control("a"), wb) } else { wa.clone() };
        let b = if wb.is_nullish() { typed(ctx.control("b"), wa) } else { wb.clone() };
        let strict = ctx.control_or("strict", Value::Bool(true)).truthy();
        let result = if strict { same_value(&a, &b) } else { same_value(&a, &b) || loose_eq(&a, &b) };
        Ok(outputs([("result", Value::Num(if result { 1.0 } else { 0.0 }))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Equals>("equals")];
