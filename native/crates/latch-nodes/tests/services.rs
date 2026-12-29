//! Replay the services nodes share against their recordings (tests/unit/vectors/services.test.ts):
//! sunrise and sunset (`latch_nodes_pure::sun`), the time values and the local hours, and
//! Schedule's first frame in zones with awkward clock changes, exactly.

mod common;

use common::{Cmp, compare, vectors_dir};
use latch_core::errors::ErrorEvents;
use latch_core::net::NoNet;
use latch_core::shared::SharedState;
use latch_core::{Clock, Ctx, EdgeState, Env, RandomSource, TimeZone};
use latch_nodes_pure::sun::{SunEvent, sun_event_at, sun_times};
use latch_value::tagged::{decode, decode_map};
use latch_value::{Map, Value};
use serde_json::Value as J;
use std::fs;

/// A recorded number or null.
fn number(v: &J) -> Option<f64> {
    match decode(v).unwrap() {
        Value::Num(n) => Some(n),
        Value::Null => None,
        other => panic!("not a number or null: {other:?}"),
    }
}

/// `Object.is` over numbers that may be missing.
fn same(a: Option<f64>, b: Option<f64>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => latch_value::same_value(&Value::Num(a), &Value::Num(b)),
        (a, b) => a.is_none() && b.is_none(),
    }
}

#[test]
fn sun_times_match_suncalc() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_services/sun.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let (mut checks, mut failures) = (0, Vec::new());
    for z in doc["zones"].as_array().unwrap() {
        let name = z["zone"].as_str().unwrap();
        let zone = TimeZone::named(name).unwrap_or_else(|| panic!("no time zone {name}"));
        for row in z["rows"].as_array().unwrap() {
            let [t, lat, lng] = [&row["t"], &row["lat"], &row["lng"]].map(|v| number(v).unwrap());
            let hours = sun_times(t, lat, lng, &zone);
            let got = [
                sun_event_at(t, lat, lng, SunEvent::Sunrise, &zone),
                sun_event_at(t, lat, lng, SunEvent::Sunset, &zone),
                hours.sunrise,
                hours.sunset,
            ];
            let want =
                [number(&row["sunrise"]), number(&row["sunset"]), number(&row["hours"][0]), number(&row["hours"][1])];
            checks += 1;
            if !got.iter().zip(&want).all(|(g, w)| same(*g, *w)) {
                failures.push(format!("{name} t={t} {lat},{lng}: expected {want:?}, got {got:?}"));
            }
        }
    }
    println!("sun: {checks} days and places, {} differ", failures.len());
    failures.truncate(30);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// A clock at one instant, in one zone.
struct At(f64, TimeZone);

impl Clock for At {
    fn date_now(&mut self) -> f64 {
        self.0
    }
    fn performance_now(&mut self) -> f64 {
        0.0
    }
    fn time_zone(&self) -> &TimeZone {
        &self.1
    }
}

struct NoDraws;

impl RandomSource for NoDraws {
    fn next_f64(&mut self) -> f64 {
        panic!("Schedule draws no random numbers")
    }
}

#[test]
fn schedule_matches_in_time_zones() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_services/schedule.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let (mut checks, mut failures) = (0, Vec::new());
    for z in doc["zones"].as_array().unwrap() {
        let name = z["zone"].as_str().unwrap();
        let zone = TimeZone::named(name).unwrap_or_else(|| panic!("no time zone {name}"));
        for row in z["rows"].as_array().unwrap() {
            let now = number(&row["now"]).unwrap();
            let controls: Map =
                row["controls"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), decode(v).unwrap())).collect();
            let want = decode_map(&row["out"]).unwrap();
            let mut node = (latch_nodes::find("schedule").expect("schedule is ported").create)();
            let (inputs, mut edges, errors, mut shared) =
                (Map::new(), EdgeState::default(), ErrorEvents::default(), SharedState::default());
            let mut clock = At(now, zone.clone());
            let env = Env {
                delta_time: 0.0,
                total_time: 0.0,
                frame_count: 0.0,
                random: &mut NoDraws,
                clock: &mut clock,
                errors: &errors,
                shared: &mut shared,
                net: &mut NoNet,
            };
            let mut ctx = Ctx::running("schedule", &inputs, &controls, None, &mut edges, env);
            let got = node.run(&mut ctx).unwrap();
            checks += 1;
            let same = got.len() == want.len()
                && want.iter().all(|(k, w)| got.get(k).is_some_and(|g| matches!(compare(w, g, 0), Cmp::Exact)));
            if !same {
                failures.push(format!("{name} now={now} {}: expected {want:?}, got {got:?}", row["controls"]));
            }
        }
    }
    println!(
        "schedule: {checks} frames in {} zones, {} differ",
        doc["zones"].as_array().unwrap().len(),
        failures.len()
    );
    failures.truncate(30);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
