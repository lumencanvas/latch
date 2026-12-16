//! Where a node's clock readings come from: `Date.now()`, `performance.now()`, and the time zone
//! `Date`'s local time is in.

use std::sync::LazyLock;

use latch_value::date::Zone;

/// Where an executor's clock readings come from: the engine's clock when running, a vector's
/// recorded readings when replaying.
pub trait Clock: Send {
    /// The engine is about to run the frame at `now_ms` (its `performance.now()` reading).
    fn frame(&mut self, _now_ms: f64) {}
    /// `Date.now()`: whole milliseconds since 1970.
    fn date_now(&mut self) -> f64;
    /// `performance.now()`: milliseconds on the engine's frame clock.
    fn performance_now(&mut self) -> f64;
    /// The zone `Date`'s local time is in (`getHours()`, `new Date(y, m, d)`): the system's, as
    /// in the browser ([`TimeZone`] says where the two can differ).
    fn time_zone(&self) -> &TimeZone {
        &SYSTEM_ZONE
    }
}

/// The system's time zone (`TZ` first, as Node and the browsers read it), looked up once.
static SYSTEM_ZONE: LazyLock<TimeZone> = LazyLock::new(|| TimeZone(jiff::tz::TimeZone::system()));

/// A time zone from the IANA database, with `Date`'s rules for local time ([`Zone`]).
///
/// The database is the system's copy (one built in where there is none, as on Windows), which the
/// OS keeps current. A browser takes the zone's name from the system too, but its rules from its
/// own copy (ICU's), so where the two are different releases the local times of a zone whose
/// rules changed differ: in tzdata 2026f Morocco leaves +01 in September 2026, in Node 22's ICU
/// (tz 2025b) it doesn't. The native runtime keeps the system's, the newer rules.
#[derive(Clone, Debug)]
pub struct TimeZone(jiff::tz::TimeZone);

impl TimeZone {
    /// The zone named `name` (`Europe/Paris`; an old alias such as `Asia/Katmandu` too), if the
    /// database has it.
    pub fn named(name: &str) -> Option<TimeZone> {
        jiff::tz::TimeZone::get(name).ok().map(TimeZone)
    }

    /// UTC.
    pub fn utc() -> TimeZone {
        TimeZone(jiff::tz::TimeZone::UTC)
    }

    /// The database's name for it, when it has one.
    pub fn name(&self) -> Option<&str> {
        self.0.iana_name()
    }

    /// The offset at `utc_ms`, in jiff's range.
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        let t = jiff::Timestamp::from_millisecond(utc_ms.floor() as i64).unwrap_or(jiff::Timestamp::UNIX_EPOCH);
        f64::from(self.0.to_offset(t).seconds()) * 1000.0
    }
}

/// 400 Gregorian years, after which the calendar repeats, weekdays and leap days included.
const CYCLE_MS: f64 = 146_097.0 * latch_value::date::MS_PER_DAY;

/// A time value moved into jiff's range (years ±9999), and how far it moved. Past the end, by
/// whole 400-year cycles: a zone's last rule (DST from the second Sunday of March) falls on the
/// same days there, as it keeps applying in V8. Before the start, to the start: the zone's
/// earliest offset (local mean time) holds for ever before it.
fn into_range(ms: f64) -> (f64, f64) {
    let (min, max) = (jiff::Timestamp::MIN.as_millisecond() as f64, jiff::Timestamp::MAX.as_millisecond() as f64);
    if ms > max {
        let shift = ((ms - max) / CYCLE_MS).ceil() * CYCLE_MS;
        (ms - shift, shift)
    } else if ms < min {
        (min, 0.0)
    } else {
        (ms, 0.0)
    }
}

impl Zone for TimeZone {
    fn offset_at(&self, utc_ms: f64) -> f64 {
        self.offset_ms(into_range(utc_ms).0)
    }

    fn to_utc(&self, local_ms: f64) -> f64 {
        // Moved so that a day later is still in range: the instant a local time names is less
        // than a day (any zone's offset) away from it.
        let (inside, shift) = into_range(local_ms + latch_value::date::MS_PER_DAY);
        let local_ms = local_ms - shift;
        if inside <= jiff::Timestamp::MIN.as_millisecond() as f64 {
            return local_ms - self.offset_at(local_ms);
        }
        self.to_utc_in_range(local_ms) + shift
    }
}

impl TimeZone {
    /// [`Zone::to_utc`] for a local time inside jiff's years: a time a change skips (a gap) moves
    /// forward by the change, one it repeats (an overlap) is the earlier, as `Date` does.
    fn to_utc_in_range(&self, local_ms: f64) -> f64 {
        let f = latch_value::date::fields(local_ms);
        // Out of range as `i16` saturates, which `DateTime::new` refuses.
        let civil = jiff::civil::DateTime::new(
            f.year as i16,
            (f.month + 1.0) as i8,
            f.date as i8,
            f.hours as i8,
            f.minutes as i8,
            f.seconds as i8,
            0,
        );
        // Within a day of the database's ends, the offset there.
        match civil.and_then(|c| self.0.to_ambiguous_timestamp(c).compatible()) {
            Ok(t) => t.as_millisecond() as f64 + f.ms,
            Err(_) => local_ms - self.offset_at(local_ms),
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::date::{local_fields, new_local, timezone_offset};

    const HOUR: f64 = 3_600_000.0;

    #[test]
    fn local_times_across_new_york_s_changes_are_read_as_date_does() {
        let ny = TimeZone::named("America/New_York").expect("the system has a tz database");
        let at = |y, m, d, h, min| new_local(y, m, d, h, min, 0.0, 0.0, &ny);
        // 8 March 2026, 02:30 doesn't happen: it is 03:30 EDT (07:30 UTC).
        assert_eq!(at(2026.0, 2.0, 8.0, 2.0, 30.0), 1_772_955_000_000.0);
        assert_eq!(local_fields(at(2026.0, 2.0, 8.0, 2.0, 30.0), &ny).hours, 3.0);
        // 1 November 2026, 01:30 happens twice: the first, EDT (05:30 UTC).
        assert_eq!(at(2026.0, 10.0, 1.0, 1.0, 30.0), 1_793_511_000_000.0);
        // An hour later the clocks read 01:30 again, now EST.
        assert_eq!(local_fields(at(2026.0, 10.0, 1.0, 1.0, 30.0) + HOUR, &ny).hours, 1.0);
        // The last rule keeps going past the database's years, and local mean time before them.
        let july = new_local(20000.0, 6.0, 1.0, 12.0, 0.0, 0.0, 0.0, &ny);
        assert_eq!(timezone_offset(july, &ny), 240.0);
        assert_eq!(timezone_offset(-8.64e15, &ny), 296.0);
    }

    #[test]
    fn zones_resolve_by_name_and_alias() {
        assert!(TimeZone::named("Asia/Katmandu").is_some());
        assert!(TimeZone::named("Mars/Olympus_Mons").is_none());
        assert_eq!(TimeZone::utc().offset_at(0.0), 0.0);
    }
}
