//! Where a node's clock readings come from: `Date.now()`, `performance.now()`, and the time zone
//! `Date`'s local time is in.

use crate::TimeZone;

/// Where an executor's clock readings come from: the engine's clock when running, a vector's
/// recorded readings when replaying.
pub trait Clock: Send {
    /// The engine is about to run the frame at `now_ms` (its `performance.now()` reading).
    fn frame(&mut self, _now_ms: f64) {}
    /// `Date.now()`: whole milliseconds since 1970.
    fn date_now(&mut self) -> f64;
    /// The time `new Date()` and `Date()` take. The same clock, but V8 reads it without calling
    /// `Date.now()`, so a recording of a node has no reading for it: a replay gives the frame's
    /// `Date.now()` instead and doesn't count it.
    fn new_date(&mut self) -> f64 {
        self.date_now()
    }
    /// `performance.now()`: milliseconds on the engine's frame clock.
    fn performance_now(&mut self) -> f64;
    /// The zone `Date`'s local time is in (`getHours()`, `new Date(y, m, d)`): the system's, as
    /// in the browser ([`TimeZone`] says where the two can differ).
    fn time_zone(&self) -> &TimeZone {
        TimeZone::system()
    }
    /// The default locale `Intl` formats and compares in when a node names none: `en-US`, as Node
    /// takes it under `LANG=C`. A live host's is the system's; a replay's is the one its vectors
    /// were recorded in.
    fn locale(&self) -> &str {
        "en-US"
    }
}

/// The engine's clock. `Date.now()` is the wall clock. `performance.now()` is the reading the
/// frame was run at, so a simulated run (the CLI's) reads the same time its frames carry.
pub struct SystemClock {
    frame_ms: f64,
    locale: String,
}

impl Default for SystemClock {
    fn default() -> Self {
        SystemClock { frame_ms: 0.0, locale: system_locale() }
    }
}

/// The system's locale as Node and Chrome on Linux take it: `LC_ALL`, `LC_MESSAGES`, then `LANG`
/// (`de_DE.UTF-8` → `de-DE`); `en-US` without one, or for `C` and `POSIX`.
#[must_use]
pub fn system_locale() -> String {
    let raw = ["LC_ALL", "LC_MESSAGES", "LANG"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()));
    let tag = raw.as_deref().and_then(|r| r.split(['.', '@']).next()).unwrap_or("").replace('_', "-");
    let well_formed = !tag.is_empty()
        && tag.split('-').all(|p| !p.is_empty() && p.len() <= 8 && p.bytes().all(|b| b.is_ascii_alphanumeric()));
    if well_formed && tag != "C" && tag != "POSIX" { tag } else { "en-US".into() }
}

impl Clock for SystemClock {
    fn frame(&mut self, now_ms: f64) {
        self.frame_ms = now_ms;
    }
    fn date_now(&mut self) -> f64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
    }
    fn performance_now(&mut self) -> f64 {
        self.frame_ms
    }
    fn locale(&self) -> &str {
        &self.locale
    }
}
