//! Replay what Motion makes of motion files against its recording (tests/unit/vectors/motions.test.ts):
//! every format, an avatar's own clips, and files it can't use. A clip that three's mixer plays turns
//! by `Math.sin`, whose last digit isn't the same in every V8 (`latch_value::math`): its numbers may
//! be [`NEAR`] the app's. All else is exact.

mod common;

use common::net::RecordedNet;
use common::vectors_dir;
use latch_net::avatar::motion_files::read_now;
use latch_value::Value;
use latch_value::tagged::decode;
use serde_json::Value as J;
use std::fs;

/// How far a turn (a unit quaternion's part) may be from the app's.
const NEAR: f64 = 1e-15;

fn numbers(v: &J) -> Vec<f64> {
    let Value::Array(xs) = decode(v).unwrap() else { panic!("not a list: {v}") };
    xs.iter().map(|x| if let Value::Num(n) = x { *n } else { panic!("not a number: {x:?}") }).collect()
}

/// Where two runs of numbers first differ by more than `near` (none: `Object.is`).
fn differs(got: &[f64], want: &[f64], near: Option<f64>) -> Option<String> {
    if got.len() != want.len() {
        return Some(format!("{} numbers, expected {}", got.len(), want.len()));
    }
    let same = |a: f64, b: f64| match near {
        Some(d) => (a - b).abs() <= d,
        None => latch_value::same_value(&Value::Num(a), &Value::Num(b)),
    };
    let i = got.iter().zip(want).position(|(a, b)| !same(*a, *b))?;
    Some(format!("number {i} is {}, expected {}", got[i], want[i]))
}

#[test]
fn motion_files_become_what_the_app_makes_of_them() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_motions/motions.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let mut failures = Vec::new();
    let cases = doc["cases"].as_array().unwrap();
    for case in cases {
        let what = case["what"].as_str().unwrap();
        let hex = case["bytes"].as_str().unwrap();
        let bytes = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
        let near = (!what.contains("VMD")).then_some(NEAR);
        let mut net = RecordedNet::default();
        let got = read_now(bytes, case["name"].as_str(), &mut net).unwrap_or_else(|| panic!("{what}: never read"));
        let motions = match (got, case["error"].as_str()) {
            (Ok(motions), None) => motions,
            (Err(e), Some(want)) if e == want => continue,
            (got, want) => {
                failures.push(format!("{what}: {:?}, expected {want:?}", got.map(|m| m.len())));
                continue;
            }
        };
        let want = case["motions"].as_array().unwrap();
        if motions.len() != want.len() {
            failures.push(format!("{what}: {} motions, expected {}", motions.len(), want.len()));
        }
        for (m, w) in motions.iter().zip(want) {
            let mut fail = |part: &str, why: String| failures.push(format!("{what}: {}: {part}: {why}", m.name));
            if Some(m.name.as_str()) != w["name"].as_str() {
                fail("name", format!("expected {}", w["name"]));
            }
            if let Some(why) = differs(&m.times, &numbers(&w["times"]), None) {
                fail("times", why);
            }
            if let Some(why) = differs(&[m.duration], &numbers(&J::Array(vec![w["duration"].clone()])), None) {
                fail("duration", why);
            }
            let bones: Vec<&str> = w["rotations"].as_array().unwrap().iter().map(|b| b[0].as_str().unwrap()).collect();
            if m.rotations.iter().map(|(b, _)| b.as_str()).ne(bones.iter().copied()) {
                fail("bones", format!("expected {bones:?}"));
                continue;
            }
            for ((bone, got), want) in m.rotations.iter().zip(w["rotations"].as_array().unwrap()) {
                if let Some(why) = differs(got, &numbers(&want[1]), near) {
                    fail(bone, why);
                }
            }
            let hips = (!w["hips"].is_null()).then(|| numbers(&w["hips"]));
            match (&m.hips, hips) {
                (Some(got), Some(want)) => {
                    if let Some(why) = differs(got, &want, near) {
                        fail("hips", why);
                    }
                }
                (None, None) => {}
                (got, _) => fail("hips", if got.is_some() { "unexpected" } else { "missing" }.into()),
            }
        }
    }
    println!("motions: {} files, {} differences", cases.len(), failures.len());
    failures.truncate(30);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
