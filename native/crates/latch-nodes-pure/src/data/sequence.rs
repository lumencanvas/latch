//! What Split, Join and Batch share: src/renderer/registry/data/sequenceHelpers.ts

use super::value_helpers::same_value;
use latch_core::Ctx;
use latch_value::Value;

/// The last value seen, for change detection.
#[derive(Default)]
pub struct Seen {
    last: Option<Value>,
}

/// `itemArrived`: with Add wired, its rising edge (with an Item there); unwired, each change of
/// a set Item.
pub fn item_arrived(ctx: &mut Ctx<'_>, seen: &mut Seen) -> bool {
    if ctx.inputs.contains_key("add") {
        return ctx.trig("add") && *ctx.input("item") != Value::Undefined;
    }
    let value = ctx.input("item");
    if value.is_nullish() {
        return false;
    }
    if seen.last.as_ref().is_some_and(|last| same_value(value, last)) {
        return false;
    }
    seen.last = Some(value.clone());
    true
}

/// `sameList`: equal item by item. (JavaScript also calls a list the same as itself; vectors
/// can't show that two were one reference.)
pub fn same_list(a: Option<&[Value]>, b: Option<&[Value]>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_value(x, y)),
        _ => false,
    }
}
