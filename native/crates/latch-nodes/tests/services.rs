//! Replay the services nodes share against their recordings (tests/unit/vectors/services.test.ts):
//! sunrise and sunset (`latch_nodes_pure::sun`), the time values and the local hours, exactly.

mod common;

use common::vectors_dir;
use latch_core::TimeZone;
use latch_nodes_pure::sun::{SunEvent, sun_event_at, sun_times};
use latch_value::Value;
use latch_value::tagged::decode;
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
