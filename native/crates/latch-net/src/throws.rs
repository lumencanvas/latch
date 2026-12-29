//! What a browser throws and web-audio-api panics with (a disconnect of what isn't connected, a
//! device that won't open): caught, and nothing printed, as the app's own `try` is silent.

use std::cell::Cell;
use std::panic::{AssertUnwindSafe, catch_unwind, set_hook, take_hook};
use std::sync::Once;

thread_local! {
    /// How many [`caught`]s this thread is inside.
    static CATCHING: Cell<usize> = const { Cell::new(0) };
}

/// `f`'s answer, or `None` when it threw. A panic anywhere else is reported as ever.
pub fn caught<R>(f: impl FnOnce() -> R) -> Option<R> {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let report = take_hook();
        set_hook(Box::new(move |info| {
            if CATCHING.get() == 0 {
                report(info);
            }
        }));
    });
    CATCHING.set(CATCHING.get() + 1);
    let answer = catch_unwind(AssertUnwindSafe(f)).ok();
    CATCHING.set(CATCHING.get() - 1);
    answer
}

#[cfg(test)]
mod tests {
    use super::caught;

    #[test]
    fn a_throw_is_nothing_and_the_next_call_runs() {
        assert_eq!(caught(|| 1), Some(1));
        assert_eq!(caught(|| -> i32 { panic!("InvalidAccessError") }), None);
        assert_eq!(caught(|| caught(|| -> i32 { panic!("inner") }).unwrap_or(2)), Some(2));
    }
}
