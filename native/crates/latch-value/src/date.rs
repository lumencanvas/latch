//! `Date`'s arithmetic: the ECMAScript algorithms that turn a time value (ms since 1970 UTC) into
//! calendar fields and back (ECMA-262 §21.4.1), in UTC or in a local time zone ([`Zone`]).
//!
//! Everything is `f64`, as in JavaScript: a field of an invalid date is NaN, and out-of-range
//! arguments roll over (`month` 12 is next January, `date` 0 the month's last day before).
//! Where V8 goes its own way it is followed: whole minutes from `getTimezoneOffset`, and its
//! bounds on `new Date`'s year and month. latch-nodes' `dates_in_time_zones` checks all of it
//! against V8 in 16 zones (`_semantics/dates.json`); `latch_core::TimeZone` is the zone.

/// Milliseconds in a day.
pub const MS_PER_DAY: f64 = 86_400_000.0;
const MS_PER_HOUR: f64 = 3_600_000.0;
const MS_PER_MINUTE: f64 = 60_000.0;
const MS_PER_SECOND: f64 = 1000.0;

/// A time zone as `Date`'s local time sees it (in the browser, the system's).
pub trait Zone {
    /// The offset from UTC at the instant `utc_ms`, in ms: local time is `utc_ms` plus this.
    fn offset_at(&self, utc_ms: f64) -> f64;
    /// `UTC(t)`: the instant of the local time `local_ms`. A local time that happens twice is
    /// the earlier instant; one that is skipped is read with the offset from before the skip
    /// (so 02:30 on a spring-forward night is 03:30), as Temporal's "compatible" has it.
    fn to_utc(&self, local_ms: f64) -> f64;
}

/// UTC as a zone: local time is UTC.
pub struct Utc;

impl Zone for Utc {
    fn offset_at(&self, _utc_ms: f64) -> f64 {
        0.0
    }
    fn to_utc(&self, local_ms: f64) -> f64 {
        local_ms
    }
}

/// A time value's calendar fields: `getFullYear()`, `getMonth()` (0–11), `getDate()`,
/// `getHours()`, `getMinutes()`, `getSeconds()`, `getMilliseconds()` and `getDay()` (0 is
/// Sunday). All NaN for an invalid date.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fields {
    pub year: f64,
    pub month: f64,
    pub date: f64,
    pub hours: f64,
    pub minutes: f64,
    pub seconds: f64,
    pub ms: f64,
    pub weekday: f64,
}

/// `Day(t)`.
fn day(t: f64) -> f64 {
    (t / MS_PER_DAY).floor()
}

/// `DayFromYear(y)`: days from 1970 to the start of year `y`.
fn day_from_year(y: f64) -> f64 {
    365.0 * (y - 1970.0) + ((y - 1969.0) / 4.0).floor() - ((y - 1901.0) / 100.0).floor()
        + ((y - 1601.0) / 400.0).floor()
}

/// `YearFromTime(t)`: the year whose start is the last at or before `t`.
fn year_from_time(t: f64) -> f64 {
    let mut y = (day(t) / 365.2425).floor() + 1970.0;
    while day_from_year(y) * MS_PER_DAY > t {
        y -= 1.0;
    }
    while day_from_year(y + 1.0) * MS_PER_DAY <= t {
        y += 1.0;
    }
    y
}

fn in_leap_year(y: f64) -> bool {
    (y % 4.0 == 0.0 && y % 100.0 != 0.0) || y % 400.0 == 0.0
}

/// The day of the year each month starts on (0-based), in a common year.
const MONTH_STARTS: [f64; 12] = [0.0, 31.0, 59.0, 90.0, 120.0, 151.0, 181.0, 212.0, 243.0, 273.0, 304.0, 334.0];

/// The day of the year `month` (0–11) starts on in year `y`.
fn month_start(month: usize, leap: bool) -> f64 {
    MONTH_STARTS[month] + if leap && month >= 2 { 1.0 } else { 0.0 }
}

/// The UTC fields of a time value.
pub fn fields(t: f64) -> Fields {
    if !t.is_finite() {
        let n = f64::NAN;
        return Fields { year: n, month: n, date: n, hours: n, minutes: n, seconds: n, ms: n, weekday: n };
    }
    let year = year_from_time(t);
    let in_year = day(t) - day_from_year(year);
    let leap = in_leap_year(year);
    let month = (0..12).rev().find(|&m| month_start(m, leap) <= in_year).unwrap_or(0);
    let within = t.rem_euclid(MS_PER_DAY);
    // `+ 0.0`: JavaScript's getters never give -0.
    Fields {
        year,
        month: month as f64,
        date: in_year - month_start(month, leap) + 1.0,
        hours: (within / MS_PER_HOUR).floor() + 0.0,
        minutes: (within / MS_PER_MINUTE).floor().rem_euclid(60.0) + 0.0,
        seconds: (within / MS_PER_SECOND).floor().rem_euclid(60.0) + 0.0,
        ms: within.rem_euclid(MS_PER_SECOND) + 0.0,
        weekday: (day(t) + 4.0).rem_euclid(7.0) + 0.0,
    }
}

/// `LocalTime(t)`: the time value shifted into `zone`.
pub fn local_time(t: f64, zone: &dyn Zone) -> f64 {
    if t.is_finite() { t + zone.offset_at(t) } else { f64::NAN }
}

/// The local fields of a time value in `zone`: `getHours()` and the rest.
pub fn local_fields(t: f64, zone: &dyn Zone) -> Fields {
    fields(local_time(t, zone))
}

/// `getTimezoneOffset()`: minutes from local time back to UTC (west of Greenwich is positive),
/// whole as V8 gives them (an integer division): New York's local mean time, 4:56:02 behind, is
/// 296.
pub fn timezone_offset(t: f64, zone: &dyn Zone) -> f64 {
    if t.is_finite() { ((t - local_time(t, zone)) / MS_PER_MINUTE).trunc() + 0.0 } else { f64::NAN }
}

/// `ToIntegerOrInfinity`.
fn integer(x: f64) -> f64 {
    if x.is_nan() { 0.0 } else { x.trunc() + 0.0 }
}

/// `MakeTime(hour, min, sec, ms)`.
pub fn make_time(hour: f64, min: f64, sec: f64, ms: f64) -> f64 {
    if !(hour.is_finite() && min.is_finite() && sec.is_finite() && ms.is_finite()) {
        return f64::NAN;
    }
    integer(hour) * MS_PER_HOUR + integer(min) * MS_PER_MINUTE + integer(sec) * MS_PER_SECOND + integer(ms)
}

/// `MakeDay(year, month, date)`: the day number of that date, months past 11 rolling into later
/// years.
pub fn make_day(year: f64, month: f64, date: f64) -> f64 {
    if !(year.is_finite() && month.is_finite() && date.is_finite()) {
        return f64::NAN;
    }
    let (y, m, dt) = (integer(year), integer(month), integer(date));
    // V8's bounds (no time value lies past them: TimeClip stops at ±273,790 years).
    if y.abs() > 1e6 || m.abs() > 1e7 {
        return f64::NAN;
    }
    let ym = y + (m / 12.0).floor();
    let mn = m.rem_euclid(12.0) as usize;
    day_from_year(ym) + month_start(mn, in_leap_year(ym)) + dt - 1.0
}

/// `MakeDate(day, time)`.
pub fn make_date(day: f64, time: f64) -> f64 {
    let tv = day * MS_PER_DAY + time;
    if tv.is_finite() { tv } else { f64::NAN }
}

/// `TimeClip(time)`: NaN past ±8.64e15 ms (±100,000,000 days from 1970).
pub fn time_clip(time: f64) -> f64 {
    if !time.is_finite() || time.abs() > 8.64e15 { f64::NAN } else { integer(time) }
}

/// `UTC(t)`: the instant of local time `t` in `zone`.
pub fn utc(t: f64, zone: &dyn Zone) -> f64 {
    if t.is_finite() { zone.to_utc(t) } else { f64::NAN }
}

/// `new Date(year, month, date, hours, minutes, seconds, ms)` in `zone`: years 0–99 are
/// 1900–1999.
#[allow(clippy::too_many_arguments)]
pub fn new_local(
    year: f64,
    month: f64,
    date: f64,
    hours: f64,
    minutes: f64,
    seconds: f64,
    ms: f64,
    zone: &dyn Zone,
) -> f64 {
    let year = if year.is_nan() {
        f64::NAN
    } else {
        let y = integer(year);
        if (0.0..=99.0).contains(&y) { 1900.0 + y } else { year }
    };
    let local = make_date(make_day(year, month, date), make_time(hours, minutes, seconds, ms));
    time_clip(utc(local, zone))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ymd(t: f64) -> (f64, f64, f64, f64) {
        let f = fields(t);
        (f.year, f.month, f.date, f.weekday)
    }

    #[test]
    fn fields_follow_the_calendar_across_eras() {
        assert_eq!(ymd(0.0), (1970.0, 0.0, 1.0, 4.0));
        assert_eq!(ymd(-1.0), (1969.0, 11.0, 31.0, 3.0));
        // 2000 is a leap year, 1900 isn't.
        assert_eq!(ymd(make_date(make_day(2000.0, 1.0, 29.0), 0.0)), (2000.0, 1.0, 29.0, 2.0));
        assert_eq!(ymd(make_date(make_day(1900.0, 1.0, 29.0), 0.0)), (1900.0, 2.0, 1.0, 4.0));
        assert_eq!(ymd(8.64e15), (275760.0, 8.0, 13.0, 6.0));
        assert_eq!(ymd(-8.64e15), (-271821.0, 3.0, 20.0, 2.0));
        let f = fields(1_766_000_123_456.0);
        assert_eq!((f.hours, f.minutes, f.seconds, f.ms), (19.0, 35.0, 23.0, 456.0));
        assert!(fields(f64::NAN).year.is_nan());
    }

    #[test]
    fn arguments_roll_over_as_date_utc_does() {
        // Date.UTC(2026, 13, 0) is the last day of 2027's January.
        assert_eq!(ymd(make_date(make_day(2026.0, 13.0, 0.0), 0.0)), (2027.0, 0.0, 31.0, 0.0));
        assert_eq!(make_date(make_day(1970.0, -1.0, 1.0), 0.0), -31.0 * MS_PER_DAY);
        assert_eq!(make_time(1.9, -0.5, 61.0, 0.0), MS_PER_HOUR + 61_000.0);
        assert!(new_local(f64::INFINITY, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, &Utc).is_nan());
        assert!(new_local(275760.0, 8.0, 14.0, 0.0, 0.0, 0.0, 0.0, &Utc).is_nan());
        assert_eq!(new_local(99.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, &Utc), make_date(make_day(1999.0, 0.0, 1.0), 0.0));
        assert_eq!(new_local(100.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, &Utc), make_date(make_day(100.0, 0.0, 1.0), 0.0));
    }
}
