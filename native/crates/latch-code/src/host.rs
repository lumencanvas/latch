//! The frame's clock and random source, for the host functions QuickJS calls (`Math.random`,
//! `Date.now`, `performance.now`).
//!
//! QuickJS keeps the functions it's given for as long as the runtime lives, so they can't borrow
//! the frame's [`Ctx`]. [`scoped`] lends it to them for one call into the runtime, through a
//! thread-local pointer that is set only while that call runs and cleared when it returns or
//! unwinds. This is the crate's only `unsafe`.

use std::cell::Cell;
use std::ptr::NonNull;

use latch_core::Ctx;

thread_local! {
    static CURRENT: Cell<Option<NonNull<Ctx<'static>>>> = const { Cell::new(None) };
}

/// Run `f` with `ctx` lent to [`random`], [`date_now`] and [`performance_now`].
pub fn scoped<R>(ctx: &mut Ctx<'_>, f: impl FnOnce() -> R) -> R {
    struct Restore(Option<NonNull<Ctx<'static>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(self.0));
        }
    }
    // The lifetime is erased here and never handed out: the functions below only call methods
    // that return numbers, and only while `f` runs (the borrow of `ctx` outlives it).
    let lent = NonNull::from(ctx).cast::<Ctx<'static>>();
    let _restore = Restore(CURRENT.with(|c| c.replace(Some(lent))));
    f()
}

/// Call `f` on the lent context; `None` outside [`scoped`].
fn with(f: impl FnOnce(&mut Ctx<'static>) -> f64) -> Option<f64> {
    // Taken while in use, so a nested call can't make a second `&mut` to it.
    let p = CURRENT.with(Cell::take)?;
    struct Put(NonNull<Ctx<'static>>);
    impl Drop for Put {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(Some(self.0)));
        }
    }
    let put = Put(p);
    // SAFETY: `p` came from a `&mut Ctx` that `scoped` holds borrowed for as long as the pointer is
    // set, and no other reference to it is live while `f` runs: `scoped`'s closure doesn't have
    // the context, and the pointer is out of the cell until `put` puts it back.
    let ctx = unsafe { &mut *put.0.as_ptr() };
    Some(f(ctx))
}

/// `Math.random()` from the frame's source (NaN outside a frame, which can't happen: the runtime
/// only runs inside [`scoped`]).
pub fn random() -> f64 {
    with(|c| c.random()).unwrap_or(f64::NAN)
}

pub fn date_now() -> f64 {
    with(|c| c.date_now()).unwrap_or(f64::NAN)
}

pub fn performance_now() -> f64 {
    with(|c| c.performance_now()).unwrap_or(f64::NAN)
}
