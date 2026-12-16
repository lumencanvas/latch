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
    seen.arrive(ctx.input("item"))
}

impl Seen {
    /// `itemArrived`'s rule with Add unwired: a set value, unless it's the one last seen.
    pub fn arrive(&mut self, value: &Value) -> bool {
        if value.is_nullish() || self.last.as_ref().is_some_and(|last| same_value(value, last)) {
            return false;
        }
        self.last = Some(value.clone());
        true
    }

    /// `slot.seen`: whether an item has arrived since the slot began (or was [`Seen::forget`]).
    pub fn seen(&self) -> bool {
        self.last.is_some()
    }

    /// `slot.seen = false`: the next item arrives whatever it is.
    pub fn forget(&mut self) {
        self.last = None;
    }
}

/// `sameList`: the same list (`a === b`: one shared array's items), or equal item by item.
pub fn same_list(a: Option<&[Value]>, b: Option<&[Value]>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) if std::ptr::eq(a, b) => true,
        (Some(a), Some(b)) => a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_value(x, y)),
        _ => false,
    }
}
