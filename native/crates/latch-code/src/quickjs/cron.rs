//! Schedule's cron patterns: the app's `services/time/cron.ts` and croner (MIT), bundled into
//! `cron.js` and run in QuickJS on the frame's `Date` (`clock.js`). croner reads and builds dates
//! in local time, so its next times land where V8's do across DST changes; its pattern syntax,
//! quirks (`L`, `#`, `?`, day-of-month OR day-of-week) and error messages are its own, which no
//! Rust cron crate matches.
//!
//! One runtime serves every Schedule, made the first time one reads a pattern.
//!
//! What differs, on purpose: a pattern gets [`TIME_LIMIT`] to find its next time. croner gives up
//! on a date that never comes (`0 0 30 2 *`) after searching, which takes V8 a few milliseconds
//! and QuickJS longer; past the limit the error says so.
//!
//! cron.js is generated, with croner's licence at its top: `npm run native:bundles` rebuilds it
//! from `cron.entry.js` (tests/unit/native/bundles.test.ts, which fails while the one checked in
//! is out of date).

use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use latch_core::Ctx;
use rquickjs::{Context, Function, Object, Runtime};

use crate::host;
use crate::js::{message, runtime};

/// The runtime's heap, shared by every Schedule.
const MEMORY_LIMIT: usize = 16 << 20;
/// How long one pattern may take to find its next time.
pub const TIME_LIMIT: Duration = Duration::from_secs(1);

const BUNDLE: &str = include_str!("../cron.js");

/// The cron runtime, or why it couldn't be made.
static CRON: LazyLock<Mutex<Result<Cron, String>>> = LazyLock::new(|| Mutex::new(Cron::new()));

struct Cron {
    deadline: Arc<Mutex<Option<Instant>>>,
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Cron {
    fn new() -> Result<Cron, String> {
        let (runtime, context) = runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        let deadline = Arc::new(Mutex::new(None::<Instant>));
        let watch = Arc::clone(&deadline);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            watch.lock().map_or(true, |d| d.is_some_and(|d| Instant::now() >= d))
        })));
        context.with(|js| {
            let made = host::install(&js).and_then(|()| js.eval::<(), _>(BUNDLE));
            made.map_err(|e| match e {
                rquickjs::Error::Exception => message(&js.catch()),
                e => e.to_string(),
            })
        })?;
        Ok(Cron { deadline, context, _runtime: runtime })
    }
}

/// `cronNext(pattern, new Date(from))`: the first time `pattern` fires strictly after `from` (ms),
/// in the clock's zone, or `None` when it never does; `Err` with croner's message for a pattern it
/// can't read.
pub fn next(ctx: &mut Ctx<'_>, pattern: &str, from: f64) -> Result<Option<f64>, String> {
    let cron = CRON.lock().unwrap_or_else(PoisonError::into_inner);
    let cron = cron.as_ref().map_err(Clone::clone)?;
    let set = |d| {
        if let Ok(mut slot) = cron.deadline.lock() {
            *slot = d;
        }
    };
    set(Some(Instant::now() + TIME_LIMIT));
    let result = host::scoped(ctx, || {
        cron.context.with(|js| {
            let called = (|| -> rquickjs::Result<Option<f64>> {
                let next: Function = js.globals().get::<_, Object>("__latchCron")?.get("next")?;
                next.call((pattern, from))
            })();
            called.map_err(|e| match e {
                rquickjs::Error::Exception => message(&js.catch()),
                e => e.to_string(),
            })
        })
    });
    let late = cron.deadline.lock().is_ok_and(|d| d.is_some_and(|d| Instant::now() >= d));
    set(None);
    match result {
        Err(_) if late => Err(format!("the pattern took longer than {} s to read", TIME_LIMIT.as_secs())),
        other => other,
    }
}
