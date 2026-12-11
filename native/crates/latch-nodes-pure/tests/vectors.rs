//! Replay the vectors the TypeScript tests recorded (tests/helpers/vectorRecorder.ts) through the
//! native executors: RUST_REWORK_PLAN_2026-12.md §4.2. Every frame's outputs must match, bit for
//! bit, or within the node's ulp allowance. Writes `<vectors>/coverage.json`.
//!
//! Run: `LATCH_VECTORS=$PWD/native/vectors npm run test:unit`, then
//! `cargo test --manifest-path native/Cargo.toml -- --nocapture`.

mod common;

use common::{Cmp, RecordedClock, RecordedDraws, compare, compare_within, merge, vectors_dir};
use latch_core::errors::{CurrentError, ErrorEvent, ErrorEvents};
use latch_core::shared::SharedState;
use latch_core::{Ctx, EdgeState, Outputs};
use latch_nodes_pure::{REGISTRY, find, tolerance};
use latch_value::Value;
use latch_value::tagged::{decode, decode_map};
use serde_json::{Value as J, json};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

/// The most cases one node may skip (dirty or opaque): this many per thousand, or
/// [`MAX_SKIPPED_ANY`] for a node with few cases.
const MAX_SKIPPED_PER_MILLE: usize = 50;
const MAX_SKIPPED_ANY: usize = 2;

#[derive(Default)]
struct Stats {
    files: usize,
    cases: usize,
    frames: usize,
    exact: usize,
    within_ulps: usize,
    max_ulps: u64,
    mismatched: usize,
    skipped_dirty: usize,
    skipped_opaque: usize,
    /// Frames recorded for a node with no native executor.
    unported_frames: usize,
}

/// Every executor in the crate is in `REGISTRY`: one written but never registered would never be
/// recorded or replayed, and nothing else would notice.
#[test]
fn every_executor_is_registered() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let lib = fs::read_to_string(src.join("lib.rs")).unwrap();
    let mut missing = Vec::new();
    let mut stack = vec![src];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let text = fs::read_to_string(&path).unwrap();
            for line in text.lines() {
                let Some(rest) = line.strip_prefix("impl Node for ") else { continue };
                let name = rest.split(|c: char| !c.is_alphanumeric() && c != '_').next().unwrap_or("");
                if !lib.contains(&format!("::{name}>")) {
                    missing.push(format!("{name} ({})", path.display()));
                }
            }
        }
    }
    assert!(missing.is_empty(), "executors not in REGISTRY: {missing:?}");
}

#[test]
fn ported_json_matches_the_registry() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ported.json");
    let registered: Vec<&str> = REGISTRY.iter().map(|p| p.id).collect();
    if std::env::var_os("LATCH_WRITE_PORTED").is_some() {
        let lines: Vec<String> = registered.iter().map(|id| format!("  \"{id}\"")).collect();
        fs::write(&path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap();
        return;
    }
    let listed: Vec<String> = serde_json::from_str(&fs::read_to_string(&path).expect("native/ported.json")).unwrap();
    assert_eq!(
        listed, registered,
        "native/ported.json (what TypeScript records) must list exactly the registry, sorted: LATCH_WRITE_PORTED=1 writes it"
    );
}

fn num(j: &J) -> f64 {
    match decode(j) {
        Ok(Value::Num(n)) => n,
        other => panic!("expected a number, got {other:?}"),
    }
}

/// A frame's `errors` snapshot as the engine's error events (empty when there's none).
fn recorded_errors(j: &J) -> ErrorEvents {
    if j.is_null() {
        return ErrorEvents::new();
    }
    let text = |v: &J| v.as_str().unwrap_or("").to_owned();
    let recent = j["recent"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| ErrorEvent {
            seq: e["seq"].as_u64().unwrap(),
            node_id: text(&e["nodeId"]),
            node: text(&e["node"]),
            ty: text(&e["type"]),
            message: e["message"].as_str().map(str::to_owned),
        })
        .collect();
    let current = j["current"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            (
                text(&c[0]),
                CurrentError { message: text(&c[1]["message"]), node: text(&c[1]["node"]), ty: text(&c[1]["type"]) },
            )
        })
        .collect();
    ErrorEvents::from_parts(j["runStart"].as_u64().unwrap(), recent, current)
}

fn compare_outputs(expected: &J, got: &Outputs, ulps: u64, tolerance: Option<f64>) -> Result<Cmp, String> {
    let expected = decode_map(expected)?;
    let mut keys_e: Vec<&String> = expected.keys().collect();
    let mut keys_g: Vec<&String> = got.keys().collect();
    keys_e.sort();
    keys_g.sort();
    if keys_e != keys_g {
        return Err(format!("ports differ: expected {keys_e:?}, got {keys_g:?}"));
    }
    let mut diffs = Vec::new();
    let cmp = merge(expected.iter().map(|(k, e)| {
        let c = match tolerance {
            Some(t) => compare_within(e, &got[k], t),
            None => compare(e, &got[k], ulps),
        };
        if matches!(c, Cmp::Diff) {
            diffs.push(format!("{k}: expected {e:?}, got {:?}", got[k]));
        }
        c
    }));
    if diffs.is_empty() { Ok(cmp) } else { Err(diffs.join("; ")) }
}

#[test]
fn replay() {
    let Some(dir) = vectors_dir() else { return };
    let mut stats: BTreeMap<String, Stats> = BTreeMap::new();
    let mut failures: Vec<String> = Vec::new();

    let mut nodes: Vec<_> = fs::read_dir(&dir).unwrap().flatten().filter(|e| e.path().is_dir()).collect();
    nodes.sort_by_key(|e| e.file_name());
    for node_dir in nodes {
        let id = node_dir.file_name().to_string_lossy().into_owned();
        if id.starts_with('_') {
            continue; // _semantics and other tables, replayed elsewhere
        }
        let ported = find(&id);
        let st = stats.entry(id.clone()).or_default();
        let mut files: Vec<_> = fs::read_dir(node_dir.path()).unwrap().flatten().map(|e| e.path()).collect();
        files.sort();
        for file in files.iter().filter(|p| p.extension().is_some_and(|x| x == "json")) {
            let doc: J = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
            assert_eq!(doc["format"], json!(1), "{}: unknown vector format", file.display());
            let source = doc["source"].as_str().unwrap_or("?").to_owned();
            st.files += 1;
            let cases = doc["cases"].as_array().cloned().unwrap_or_default();
            let Some(p) = ported else {
                st.unported_frames += cases.iter().map(|c| c["frames"].as_array().map_or(0, Vec::len)).sum::<usize>();
                continue;
            };
            for case in &cases {
                st.cases += 1;
                if case["dirty"] == json!(true) {
                    st.skipped_dirty += 1;
                    continue;
                }
                if case["opaque"] == json!(true) {
                    st.skipped_opaque += 1;
                    continue;
                }
                let mut node = (p.create)();
                let mut edges = EdgeState::default();
                // A case starts after `resetNodeState()`, which disposes every lifecycle (the message
                // bus too); its frames call the executor directly, so no frame hooks run.
                let mut shared = SharedState::new();
                for (fi, frame) in case["frames"].as_array().unwrap().iter().enumerate() {
                    st.frames += 1;
                    let inputs = decode_map(&frame["inputs"]).unwrap();
                    let controls = decode_map(&frame["controls"]).unwrap();
                    let mut draws = RecordedDraws::new(&frame["random"]);
                    let mut clock = RecordedClock::new(frame);
                    let errors = recorded_errors(&frame["errors"]);
                    let node_id = case["nodeId"].as_str().unwrap_or("");
                    let mut ctx = Ctx::new(&inputs, &controls, &mut edges)
                        .with_random(&mut draws)
                        .with_clock(&mut clock)
                        .with_node_id(node_id)
                        .with_errors(&errors)
                        .with_shared(&mut shared);
                    ctx.delta_time = num(&frame["dt"]);
                    ctx.total_time = num(&frame["t"]);
                    ctx.frame_count = num(&frame["frame"]);
                    let got = node.run(&mut ctx);
                    let place = || {
                        format!(
                            "{id} | {source} | {} | {} frame {fi}",
                            case["test"].as_str().unwrap_or(""),
                            case["nodeId"].as_str().unwrap_or("")
                        )
                    };
                    let outcome = match (frame.get("error"), &got) {
                        // The same message: it is what the node's error badge shows. A recorded
                        // `opaque:` frame is a value the recorder couldn't write, not a throw.
                        (Some(J::String(e)), Err(g)) if e.starts_with("opaque:") || *e == g.0 => Ok(Cmp::Exact),
                        (Some(e), Err(g)) => Err(format!("expected the error {e}, got {:?}", g.0)),
                        (Some(e), Ok(out)) => Err(format!("expected an error ({e}), got {out:?}")),
                        (None, Err(e)) => Err(format!("unexpected error {e:?}")),
                        (None, Ok(out)) => compare_outputs(&frame["out"], out, p.ulps, tolerance(p.id)),
                    };
                    let outcome = match draws.mismatch().or_else(|| clock.mismatch()) {
                        Some(m) => Err(m),
                        None => outcome,
                    };
                    match outcome {
                        Ok(Cmp::Exact) => st.exact += 1,
                        Ok(Cmp::Ulps(d)) => {
                            st.within_ulps += 1;
                            st.max_ulps = st.max_ulps.max(d);
                        }
                        Ok(Cmp::Diff) => unreachable!("compare_outputs reports a Diff as an error"),
                        Err(msg) => {
                            st.mismatched += 1;
                            failures
                                .push(format!("{}: {msg}\n    inputs {inputs:?}\n    controls {controls:?}", place()));
                        }
                    }
                    // The TypeScript side stops a case at its first error.
                    if frame.get("error").is_some() || got.is_err() {
                        break;
                    }
                }
            }
        }
    }

    // The coverage report (§4.5): what the planner's "has a native executor" flag will read.
    let report: serde_json::Map<String, J> = stats
        .iter()
        .map(|(id, s)| {
            let ulps = find(id).map(|p| p.ulps);
            (
                id.clone(),
                json!({
                    "ported": ulps.is_some(), "ulpAllowance": ulps, "files": s.files, "cases": s.cases,
                    "frames": s.frames, "exact": s.exact, "withinUlps": s.within_ulps, "maxUlps": s.max_ulps,
                    "mismatched": s.mismatched, "unportedFrames": s.unported_frames,
                    "skipped": { "dirty": s.skipped_dirty, "opaque": s.skipped_opaque },
                }),
            )
        })
        .collect();
    fs::write(dir.join("coverage.json"), serde_json::to_string_pretty(&report).unwrap()).unwrap();

    println!(
        "\n{:<18} {:>5} {:>6} {:>7} {:>6} {:>8} {:>8} {:>7}",
        "node", "files", "cases", "frames", "exact", "in ulps", "max ulp", "differ"
    );
    for (id, s) in &stats {
        if find(id).is_some() {
            println!(
                "{id:<18} {:>5} {:>6} {:>7} {:>6} {:>8} {:>8} {:>7}",
                s.files, s.cases, s.frames, s.exact, s.within_ulps, s.max_ulps, s.mismatched
            );
            let skipped = s.skipped_dirty + s.skipped_opaque;
            if skipped > 0 {
                println!("{:<18} skipped {skipped} cases (dirty {}, opaque {})", "", s.skipped_dirty, s.skipped_opaque);
            }
        }
    }
    let unported: usize = stats.values().map(|s| s.unported_frames).sum();
    if unported > 0 {
        println!("{unported} frames recorded for nodes with no native executor yet");
    }

    for p in REGISTRY {
        let replayed = stats.get(p.id).map_or(0, |s| s.frames);
        assert!(replayed > 0, "no vectors replayed for {}: is it in native/ported.json?", p.id);
        // A skipped case checks nothing: past a few, a node is mostly unchecked while it passes.
        if let Some(s) = stats.get(p.id) {
            let skipped = s.skipped_dirty + s.skipped_opaque;
            assert!(
                skipped <= MAX_SKIPPED_ANY || skipped * 1000 <= s.cases * MAX_SKIPPED_PER_MILLE,
                "{}: {skipped} of {} cases skipped (dirty {}, opaque {}), over {MAX_SKIPPED_PER_MILLE}‰ and over {MAX_SKIPPED_ANY}",
                p.id,
                s.cases,
                s.skipped_dirty,
                s.skipped_opaque
            );
        }
    }
    if !failures.is_empty() {
        let shown: Vec<&String> = failures.iter().take(30).collect();
        panic!(
            "{} frames differ from TypeScript:\n{}",
            failures.len(),
            shown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n")
        );
    }
}

#[test]
fn every_ported_node_has_a_definition() {
    for p in REGISTRY {
        let def = latch_defs::get(p.id).unwrap_or_else(|| panic!("{} is not in native/defs/nodes.json", p.id));
        // None of these declares an output: a Subflow's and a Replicator's ports come from their
        // subflow, a Subflow Output's value leaves through the instance, an Oscilloscope's
        // outputs are for its own view, and Send's value leaves by the message bus.
        let undeclared = ["subflow", "replicator", "subflow-output", "oscilloscope", "send"].contains(&p.id);
        assert!(undeclared || !def.outputs.is_empty(), "{} has no outputs", p.id);
    }
}
