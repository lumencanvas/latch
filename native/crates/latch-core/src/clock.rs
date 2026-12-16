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
}

/// The engine's clock. `Date.now()` is the wall clock. `performance.now()` is the reading the
/// frame was run at, so a simulated run (the CLI's) reads the same time its frames carry.
#[derive(Default)]
pub struct SystemClock {
    frame_ms: f64,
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
}
