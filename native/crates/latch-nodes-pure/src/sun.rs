//! Sunrise and sunset, for Clock and Schedule: src/renderer/services/time/sun.ts, and the part of
//! suncalc 2.1.4's `getTimes` it uses (the sun's upper edge at the horizon, -0.833°, at sea level,
//! on the solar day nearest the date), ported line for line so the arithmetic rounds as it does
//! in V8.
//!
//! Two differences. The app keeps its last answer for the local day and place; this works it out
//! again, which gives the same answer unless the system's zone changes during the day (the app's
//! key leaves the zone out, so it keeps the old zone's times until the day or place changes). And
//! where suncalc's root search can't narrow below 1e-8 days
//! (more than 1e-8 between neighbouring doubles: dates near the ends of `Date`'s range) it loops
//! for ever in V8; here it gives up after [`MAX_STEPS`] and the sun doesn't rise or set.
//!
//! suncalc is Copyright (c) 2026, Volodymyr Agafonkin, under this licence:
//!
//! Redistribution and use in source and binary forms, with or without modification, are permitted
//! provided that the following conditions are met:
//!
//! 1. Redistributions of source code must retain the above copyright notice, this list of
//!    conditions and the following disclaimer.
//! 2. Redistributions in binary form must reproduce the above copyright notice, this list of
//!    conditions and the following disclaimer in the documentation and/or other materials
//!    provided with the distribution.
//!
//! THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
//! IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY
//! AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
//! CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
//! CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
//! SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
//! THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR
//! OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
//! POSSIBILITY OF SUCH DAMAGE.

// suncalc's negated comparisons stay as written: NaN makes each of them true, which is how a NaN
// input or an unfound root comes out as no sunrise.
#![allow(clippy::neg_cmp_op_on_partial_ord)]

use std::f64::consts::PI;

use latch_value::date::{Zone, local_fields, new_local, time_clip};
use latch_value::math::{acos, asin, atan2, cos, sin};
use latch_value::number::js_round;

const RAD: f64 = PI / 180.0;
const DAY_MS: f64 = 1000.0 * 60.0 * 60.0 * 24.0;
const J1970: f64 = 2_440_588.0;
const J2000: f64 = 2_451_545.0;
const J0: f64 = 0.0009;
/// The sun's upper edge on the horizon, refraction included.
const SUNRISE_ANGLE: f64 = -0.833;
/// Steps of the root search before giving up (it takes about 30 where it ends).
pub const MAX_STEPS: usize = 1000;

/// Sunrise and sunset on the local day, as local decimal hours (18.5 is 18:30), so they compare
/// with a clock's `hour + minute / 60`; `None` where the sun doesn't rise or set that day.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SunTimes {
    pub sunrise: Option<f64>,
    pub sunset: Option<f64>,
}

/// Which of the two.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SunEvent {
    Sunrise,
    Sunset,
}

/// `sunTimes(date, latitude, longitude)`: the local day of the time value `t` in `zone`.
pub fn sun_times(t: f64, latitude: f64, longitude: f64, zone: &dyn Zone) -> SunTimes {
    let (rise, set) = get_times(local_noon(t, zone), latitude, longitude);
    let hours = |at: Option<f64>| {
        at.filter(|t| !t.is_nan()).map(|t| {
            let f = local_fields(t, zone);
            f.hours + f.minutes / 60.0 + f.seconds / 3600.0
        })
    };
    SunTimes { sunrise: hours(rise), sunset: hours(set) }
}

/// `sunEventAt(date, latitude, longitude, event)`: the time value of `event` on the local day of
/// `t`, or `None` where it doesn't happen that day.
pub fn sun_event_at(t: f64, latitude: f64, longitude: f64, event: SunEvent, zone: &dyn Zone) -> Option<f64> {
    let (rise, set) = get_times(local_noon(t, zone), latitude, longitude);
    match event {
        SunEvent::Sunrise => rise,
        SunEvent::Sunset => set,
    }
    .filter(|t| !t.is_nan())
}

/// `new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)`.
fn local_noon(t: f64, zone: &dyn Zone) -> f64 {
    let f = local_fields(t, zone);
    new_local(f.year, f.month, f.date, 12.0, 0.0, 0.0, 0.0, zone)
}

/// `fromJulian(j).valueOf()`: `new Date(ms)` keeps whole milliseconds, or is invalid (NaN).
fn from_julian(j: f64) -> f64 {
    time_clip((j + 0.5 - J1970) * DAY_MS)
}

fn to_days(ms: f64) -> f64 {
    ms / DAY_MS - 0.5 + J1970 - J2000
}

/// ΔT, Terrestrial Time minus Universal Time, in seconds (Espenak and Meeus' polynomials).
fn delta_t(d: f64) -> f64 {
    let y = 2000.0 + d / 365.2425;
    if y < 1920.0 {
        let t = y - 1900.0;
        return -2.79 + t * (1.494119 + t * (-0.0598939 + t * (0.0061966 - t * 0.000197)));
    }
    if y < 1941.0 {
        let t = y - 1920.0;
        return 21.20 + t * (0.84493 + t * (-0.076100 + t * 0.0020936));
    }
    if y < 1961.0 {
        let t = y - 1950.0;
        return 29.07 + t * (0.407 + t * (-1.0 / 233.0 + t / 2547.0));
    }
    if y < 1986.0 {
        let t = y - 1975.0;
        return 45.45 + t * (1.067 + t * (-1.0 / 260.0 - t / 718.0));
    }
    if y < 2005.0 {
        let t = y - 2000.0;
        return 63.86 + t * (0.3345 + t * (-0.060374 + t * (0.0017275 + t * (0.000651814 + t * 0.00002373599))));
    }
    if y < 2050.0 {
        let t = y - 2000.0;
        return 62.92 + t * (0.32217 + t * 0.005589);
    }
    let t = (y - 1820.0) / 100.0;
    -20.0 + 32.0 * t * t - 0.5628 * (2150.0 - y)
}

fn to_days_tt(d: f64) -> f64 {
    d + delta_t(d) / 86400.0
}

fn sidereal_time(d: f64, lw: f64) -> f64 {
    RAD * (280.46061837 + 360.98564736629 * d) - lw
}

/// The sun's right ascension and declination (Meeus, chapter 25), radians.
fn sun_coords(d: f64) -> (f64, f64) {
    let t = d / 36525.0;
    let l0 = RAD * (280.46646 + t * (36000.76983 + t * 0.0003032));
    let m = RAD * (357.52911 + t * (35999.05029 - t * 0.0001537));
    let sin_m = sin(m);
    let cos_m = cos(m);
    let c = RAD
        * ((1.914602 - t * (0.004817 + t * 0.000014)) * sin_m
            + (0.019993 - 0.000101 * t) * 2.0 * sin_m * cos_m
            + 0.000289 * sin_m * (3.0 - 4.0 * sin_m * sin_m));
    let om = RAD * (125.04 - 1934.136 * t);
    let l = l0 + c - RAD * (0.00569 + 0.00478 * sin(om));
    let e = RAD * (23.439291 - t * (0.0130042 + t * (0.00000016 - t * 0.000000504))) + RAD * 0.00256 * cos(om);
    (atan2(cos(e) * sin(l), cos(l)), asin(sin(e) * sin(l)))
}

fn dec(d: f64) -> f64 {
    sun_coords(to_days_tt(d)).1
}

fn wrap_pi(a: f64) -> f64 {
    a - 2.0 * PI * js_round(a / (2.0 * PI))
}

fn solar_transit(mut dt: f64, lw: f64) -> f64 {
    for _ in 0..3 {
        let h = wrap_pi(sidereal_time(dt, lw) - sun_coords(to_days_tt(dt)).0);
        dt -= h / (2.0 * PI);
    }
    dt
}

/// `getSetJ`: the day at which the sun's altitude crosses `h0` between `a` and `b`, where its
/// sines are `sa` and `sb`; NaN where it doesn't.
#[allow(clippy::too_many_arguments)]
fn get_set_j(h0: f64, mut a: f64, mut b: f64, sa: f64, sb: f64, dt: f64, lw: f64, phi: f64, dec_t: f64) -> f64 {
    let s0 = sin(h0);
    let rising = sa < sb;
    if !((sa - s0) * (sb - s0) <= 0.0) {
        return f64::NAN;
    }
    let cos_h0 = (s0 - sin(phi) * sin(dec_t)) / (cos(phi) * cos(dec_t));
    let h0_angle = if cos_h0 <= -1.0 {
        PI
    } else if cos_h0 >= 1.0 {
        0.0
    } else {
        acos(cos_h0)
    };
    let mut d = dt + (if rising { -h0_angle } else { h0_angle }) / (2.0 * PI);
    let mut dx = b - a;
    for _ in 0..MAX_STEPS {
        let (ra, dec) = sun_coords(to_days_tt(d));
        let h = sidereal_time(d, lw) - ra;
        let k = cos(phi) * cos(dec);
        let f = sin(phi) * sin(dec) + k * cos(h) - s0;
        if (f < 0.0) == rising {
            a = d;
        } else {
            b = d;
        }
        let step = f / (2.0 * PI * k * sin(h));
        if d + step > a && d + step < b && step.abs() <= dx.abs() / 2.0 {
            dx = step;
            d += step;
            if step.abs() < 1e-5 {
                return d;
            }
        } else {
            dx = (b - a) / 2.0;
            d = a + dx;
            if b - a < 1e-8 {
                return d;
            }
        }
    }
    f64::NAN
}

/// `getTimes(date, lat, lng)`'s sunrise and sunset, as time values (`None` for suncalc's null; an
/// invalid date is NaN).
fn get_times(date: f64, lat: f64, lng: f64) -> (Option<f64>, Option<f64>) {
    let lw = RAD * -lng;
    let phi = RAD * lat;
    // observerAngle(0): -2.076 * sqrt(0) / 60.
    let dh = -2.076 * 0.0_f64.sqrt() / 60.0;
    // solarDayTransit without a UTC offset: the solar day nearest `date`.
    let lon = J0 + lw / (2.0 * PI);
    let dt = solar_transit(js_round(to_days(date) - lon) + lon, lw);
    let dec_dt = dec(dt);

    let s_noon = cos(phi - dec_dt);
    let s_nadir1 = -cos(phi + dec(dt - 0.5));
    let s_nadir2 = -cos(phi + dec(dt + 0.5));

    let start = dt - 0.5;
    let end = start + 1.0;
    let prev = start < dt - 0.5;
    let next = end > dt + 0.5;
    let dt2 = if prev {
        solar_transit(dt - 1.0, lw)
    } else if next {
        solar_transit(dt + 1.0, lw)
    } else {
        dt
    };
    let dec2 = if dt2 == dt { dec_dt } else { dec(dt2) };
    let s_noon2 = cos(phi - dec2);

    let h0 = (SUNRISE_ANGLE + dh) * RAD;
    let mut jrise = get_set_j(h0, dt - 0.5, dt, s_nadir1, s_noon, dt, lw, phi, dec_dt);
    let mut jset = get_set_j(h0, dt, dt + 0.5, s_noon, s_nadir2, dt, lw, phi, dec_dt);
    if next && !(jrise >= start) {
        jrise = get_set_j(h0, dt + 0.5, dt2, s_nadir2, s_noon2, dt2, lw, phi, dec2);
    }
    if prev && !(jset < end) {
        jset = get_set_j(h0, dt2, dt - 0.5, s_noon2, s_nadir1, dt2, lw, phi, dec2);
    }
    let within = |j: f64| (j >= start && j < end).then(|| from_julian(j + J2000));
    (within(jrise), within(jset))
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::date::Utc;

    #[test]
    fn london_midsummer_and_the_polar_day() {
        // suncalc 2.1.4 in V8: 21 June 2026, 51.5° N 0.1° W.
        let t = 1_782_000_000_000.0;
        assert_eq!(get_times(t, 51.5, -0.1), (Some(1_781_926_970_953.0), Some(1_781_986_873_500.0)));
        assert_eq!(get_times(t, 89.9, 0.0), (None, None));
        let s = sun_times(t, 51.5, -0.1, &Utc);
        assert!(s.sunrise.is_some_and(|h| (3.7..3.8).contains(&h)), "{s:?}");
    }

    #[test]
    fn the_search_gives_up_where_v8_never_ends() {
        // suncalc doesn't return for this date in V8 (measured, with a timeout); returning at all
        // is the test.
        let _ = get_times(-8.64e15 + 43_200_000.0, 51.5, -0.1);
    }
}
