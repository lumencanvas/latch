//! `schedule`: src/renderer/registry/timing/schedule/node.ts, with `parseTimes`, `nextTime` and
//! `describeNext` from services/time/schedule.ts. Times are local, in the clock's zone
//! (`ctx.time_zone()`), on `latch_value::date`; sunrise and sunset are `latch_nodes_pure::sun`'s;
//! cron patterns go through croner, in JavaScript, which is why the node lives here. A page is held
//! running around a fire time ([`Net::wake_for`](latch_core::net::Net::wake_for)).

use std::collections::BTreeSet;

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, TimeZone};
use latch_nodes_pure::sun::{SunEvent, sun_event_at};
use latch_value::date::{local_fields, new_local, time_clip};
use latch_value::json::stringify;
use latch_value::number::{is_js_space, js_max, js_min, js_round, js_trim, number_to_string};
use latch_value::{Map, Value};

use crate::engine::cron;

const TRIGGER: f64 = 1.0;
/// How far ahead to look for a sunrise or sunset (polar night and day last months).
const SUN_SEARCH_DAYS: i32 = 400;
const MS_PER_DAY: f64 = 86_400_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Days {
    Every,
    Weekdays,
    Weekends,
}

impl Days {
    fn name(self) -> &'static str {
        match self {
            Days::Every => "every",
            Days::Weekdays => "weekdays",
            Days::Weekends => "weekends",
        }
    }

    /// `dayAllowed`: whether time value `t` falls on one of these days, in `zone`.
    fn allow(self, t: f64, zone: &TimeZone) -> bool {
        let wd = local_fields(t, zone).weekday;
        match self {
            Days::Every => true,
            Days::Weekdays => (1.0..=5.0).contains(&wd),
            Days::Weekends => wd == 0.0 || wd == 6.0,
        }
    }
}

/// `ScheduleSpec`.
#[derive(Debug, Clone, PartialEq)]
enum Spec {
    /// Seconds after midnight, sorted.
    Time {
        times: Vec<f64>,
        days: Days,
    },
    Sun {
        event: SunEvent,
        offset_min: f64,
        latitude: f64,
        longitude: f64,
        days: Days,
    },
    Cron {
        pattern: String,
    },
}

impl Spec {
    /// As `JSON.stringify` writes the spec object, for the key that says when to work the next
    /// time out again.
    fn json(spec: Option<&Spec>) -> String {
        let field = |pairs: Vec<(&str, Value)>| {
            Value::object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect::<Map>())
        };
        let value = match spec {
            None => Value::Null,
            Some(Spec::Cron { pattern }) => field(vec![("mode", "cron".into()), ("pattern", pattern.as_str().into())]),
            Some(Spec::Sun { event, offset_min, latitude, longitude, days }) => field(vec![
                ("mode", "sun".into()),
                ("event", event_name(*event).into()),
                ("offsetMin", Value::Num(*offset_min)),
                ("latitude", Value::Num(*latitude)),
                ("longitude", Value::Num(*longitude)),
                ("days", days.name().into()),
            ]),
            Some(Spec::Time { times, days }) => field(vec![
                ("mode", "time".into()),
                ("times", Value::array(times.iter().map(|t| Value::Num(*t)).collect())),
                ("days", days.name().into()),
            ]),
        };
        stringify(&value).unwrap_or_default()
    }
}

fn event_name(event: SunEvent) -> &'static str {
    match event {
        SunEvent::Sunrise => "sunrise",
        SunEvent::Sunset => "sunset",
    }
}

/// `readSpec`: the spec the controls (and inputs) describe, or why there is none.
fn read_spec(ctx: &Ctx<'_>) -> (Option<Spec>, String) {
    let days = match ctx.str("days", "every").as_str() {
        "weekdays" => Days::Weekdays,
        "weekends" => Days::Weekends,
        _ => Days::Every,
    };
    match ctx.str("mode", "time").as_str() {
        "cron" => {
            let pattern = js_trim(&ctx.str("cron", "0 * * * *")).to_owned();
            if pattern.is_empty() {
                (None, "type a cron pattern, like 0 * * * * (every hour)".into())
            } else {
                (Some(Spec::Cron { pattern }), String::new())
            }
        }
        "sun" => {
            // Rounded so a wired Location's jitter doesn't recompute (a few metres moves sunset by nothing).
            let round = |v: f64| js_round(v * 1000.0) / 1000.0;
            let clamp = |v: f64, limit: f64| js_max(-limit, js_min(limit, v));
            let event = if ctx.str("event", "sunset") == "sunrise" { SunEvent::Sunrise } else { SunEvent::Sunset };
            let spec = Spec::Sun {
                event,
                offset_min: clamp(ctx.num("offset", 0.0), 720.0),
                latitude: round(clamp(ctx.num("latitude", 0.0), 90.0)),
                longitude: round(clamp(ctx.num("longitude", 0.0), 180.0)),
                days,
            };
            (Some(spec), String::new())
        }
        _ => match parse_times(&ctx.str("times", "09:00")) {
            Ok(times) => (Some(Spec::Time { times, days }), String::new()),
            Err(e) => (None, e),
        },
    }
}

/// `parseTimes`: "09:00, 18:30" → seconds after midnight, sorted, no repeats. 24-hour, or with
/// am/pm.
fn parse_times(text: &str) -> Result<Vec<f64>, String> {
    let mut times = BTreeSet::new();
    for raw in text.split([',', ';', '\n']) {
        let part = js_trim(raw);
        if part.is_empty() {
            continue;
        }
        let time = read_time(part).and_then(|(h, min, s, ampm)| {
            let hour = match ampm {
                Some(pm) if h == 12 => u32::from(pm) * 12,
                Some(true) => h + 12,
                _ => h,
            };
            let ok = hour <= 23 && min <= 59 && s <= 59 && (ampm.is_none() || (1..=12).contains(&h));
            ok.then_some(hour * 3600 + min * 60 + s)
        });
        let Some(t) = time else {
            return Err(format!("\"{part}\" isn't a time: write it like 18:30 or 6:30 pm"));
        };
        times.insert(t);
    }
    if times.is_empty() {
        return Err("type a time, like 18:30".into());
    }
    Ok(times.into_iter().map(f64::from).collect())
}

/// `/^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(am|pm)?$/i`: the hour, minutes, seconds and whether
/// it's pm (`None` without am or pm). Each part can only start where the one before can't go on,
/// so reading greedily is the regex's one match.
fn read_time(part: &str) -> Option<(u32, u32, u32, Option<bool>)> {
    let mut rest = part;
    let digits = |s: &str, max: usize| s.bytes().take(max).take_while(u8::is_ascii_digit).count();
    let n = digits(rest, 2);
    if n == 0 {
        return None;
    }
    let hour = rest[..n].parse().ok()?;
    rest = &rest[n..];
    let mut colon_pair = || {
        let two = rest.strip_prefix(':').filter(|r| digits(r, 2) == 2)?;
        let v = two[..2].parse().ok()?;
        rest = &two[2..];
        Some(v)
    };
    let min = colon_pair().unwrap_or(0);
    let sec = colon_pair().unwrap_or(0);
    rest = rest.trim_start_matches(is_js_space);
    let ampm = match rest.as_bytes() {
        [] => None,
        [a, m] if m.eq_ignore_ascii_case(&b'm') && a.eq_ignore_ascii_case(&b'a') => Some(false),
        [p, m] if m.eq_ignore_ascii_case(&b'm') && p.eq_ignore_ascii_case(&b'p') => Some(true),
        _ => return None,
    };
    Some((hour, min, sec, ampm))
}

/// `nextTime`: the first time the schedule fires strictly after `from`, or `None` when it never
/// does; `Err` for a cron pattern croner can't read.
fn next_time(spec: &Spec, from: f64, ctx: &mut Ctx<'_>) -> Result<Option<f64>, String> {
    if let Spec::Cron { pattern } = spec {
        return cron::next(ctx, js_trim(pattern), from).map_err(|e| {
            let e = e.strip_prefix("CronPattern:").map_or(e.as_str(), |r| r.trim_start_matches(is_js_space));
            format!("couldn't read the cron pattern: {e}")
        });
    }
    let zone = ctx.time_zone().clone();
    let f = local_fields(from, &zone);
    let local =
        |day: i32, h: f64, m: f64, s: f64| new_local(f.year, f.month, f.date + f64::from(day), h, m, s, 0.0, &zone);
    // A sun time shifted by up to 12 h can land on the next day, so yesterday's may fire today.
    let (first, span) = if matches!(spec, Spec::Sun { .. }) { (-1, SUN_SEARCH_DAYS) } else { (0, 8) };
    for i in first..span {
        let day = local(i, 12.0, 0.0, 0.0);
        match spec {
            Spec::Time { times, days } => {
                if !days.allow(day, &zone) {
                    continue;
                }
                for &t in times {
                    let at = local(i, (t / 3600.0).floor(), ((t % 3600.0) / 60.0).floor(), t % 60.0);
                    if at > from {
                        return Ok(Some(at));
                    }
                }
            }
            Spec::Sun { event, offset_min, latitude, longitude, days } => {
                let Some(ev) = sun_event_at(day, *latitude, *longitude, *event, &zone) else { continue };
                // To the minute: sun times aren't more accurate than that, and "today 16:50" reads better.
                let at = time_clip(js_round((ev + offset_min * 60_000.0) / 60_000.0) * 60_000.0);
                // Days is about the day it fires, which a large offset can move off the sun event's day.
                if at > from && days.allow(at, &zone) {
                    return Ok(Some(at));
                }
            }
            Spec::Cron { .. } => unreachable!("read above"),
        }
    }
    Ok(None)
}

const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// `describeNext`: "today 18:42", "tomorrow 07:13", "Sat 09:00", "12 Dec 09:00", "3 Jan 2028 09:00".
fn describe_next(at: f64, now: f64, zone: &TimeZone) -> String {
    let two = |n: f64| format!("{:0>2}", number_to_string(n));
    let (a, n) = (local_fields(at, zone), local_fields(now, zone));
    let seconds = if a.seconds != 0.0 && !a.seconds.is_nan() { format!(":{}", two(a.seconds)) } else { String::new() };
    let clock = format!("{}:{}{seconds}", two(a.hours), two(a.minutes));
    let midnight = |f: &latch_value::date::Fields| new_local(f.year, f.month, f.date, 0.0, 0.0, 0.0, 0.0, zone);
    let days = js_round((midnight(&a) - midnight(&n)) / MS_PER_DAY);
    if days == 0.0 {
        return format!("today {clock}");
    }
    if days == 1.0 {
        return format!("tomorrow {clock}");
    }
    let name = |names: &[&'static str], i: f64| names.get(i as usize).copied().unwrap_or("undefined");
    if days > 1.0 && days < 7.0 {
        return format!("{} {clock}", name(&WEEKDAYS, a.weekday));
    }
    let year = if a.year == n.year { String::new() } else { format!(" {}", number_to_string(a.year)) };
    format!("{} {}{year} {clock}", number_to_string(a.date), name(&MONTHS, a.month))
}

#[derive(Default)]
pub struct Schedule {
    /// What the next time was worked out for; a change works it out again.
    key: String,
    next_at: Option<f64>,
    error: String,
}

impl Node for Schedule {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let enabled = match ctx.input("enabled") {
            Value::Undefined => ctx.bool("enabled", true),
            v => v.truthy(),
        };
        let now = ctx.date_now();

        // Fire first, with the time worked out before: a setting changing in the same frame must not lose it.
        let pressed = ctx.take_press("fire");
        let due = enabled && self.next_at.is_some_and(|at| now >= at);
        let node = ctx.node_id;
        if due && let Some(net) = ctx.net() {
            net.woke(node);
        }

        let (spec, error) = read_spec(ctx);
        let key = format!("{enabled}|{}", Spec::json(spec.as_ref()));
        if due || key != self.key {
            self.key = key;
            self.error = error;
            self.next_at = None;
            if let Some(spec) = spec.as_ref().filter(|_| enabled) {
                match next_time(spec, now, ctx) {
                    Ok(Some(at)) => self.next_at = Some(at),
                    Ok(None) => {
                        self.error = match spec {
                            Spec::Sun { event, .. } => {
                                format!("no {} at this place in the next year", event_name(*event))
                            }
                            _ => "this pattern doesn't fire again".into(),
                        }
                    }
                    Err(e) => self.error = e,
                }
            }
            if let Some(net) = ctx.net() {
                net.wake_for(node, self.next_at, now);
            }
        }

        let next = match self.next_at {
            Some(at) => describe_next(at, now, ctx.time_zone()),
            None if enabled => String::new(),
            None => "off".into(),
        };
        let mut out = Outputs::new();
        out.insert("trigger".into(), Value::Num(if due || pressed { TRIGGER } else { 0.0 }));
        out.insert("next".into(), Value::from(next));
        out.insert("nextIn".into(), Value::Num(self.next_at.map_or(-1.0, |at| js_max(0.0, (at - now) / 1000.0))));
        if !self.error.is_empty() {
            out.insert("_error".into(), Value::from(self.error.as_str()));
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Schedule>("schedule")];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::map;

    #[test]
    fn a_place_is_read_to_a_thousandth_of_a_degree() {
        let controls =
            map(&[("mode", "sun".into()), ("latitude", Value::Num(66.00049)), ("longitude", Value::Num(15.00049))]);
        let mut edges = latch_core::EdgeState::default();
        let inputs = Map::new();
        let ctx = Ctx::new(&inputs, &controls, &mut edges);
        let (spec, _) = read_spec(&ctx);
        assert!(matches!(spec, Some(Spec::Sun { latitude: 66.0, longitude: 15.0, .. })), "{spec:?}");
    }

    #[test]
    fn times_read_as_parse_times_reads_them() {
        assert_eq!(parse_times("18:30, 9:00;9:00\n 6:30 pm"), Ok(vec![32400.0, 66600.0]));
        assert_eq!(parse_times("12 am, 12pm, 1:02:03 AM, 23:59:59"), Ok(vec![0.0, 3723.0, 43200.0, 86399.0]));
        for bad in ["24:00", "9:5", "0 am", "13 pm", "9:60", "123", "9 a", "9::00", "9:00:00:00", "x"] {
            assert_eq!(
                parse_times(bad),
                Err(format!("\"{bad}\" isn't a time: write it like 18:30 or 6:30 pm")),
                "{bad}"
            );
        }
        assert_eq!(parse_times(" , ;"), Err("type a time, like 18:30".into()));
    }
}
