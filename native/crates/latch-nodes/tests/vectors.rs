//! Replay the vectors the TypeScript tests recorded (tests/helpers/vectorRecorder.ts) through the
//! native executors: RUST_REWORK_PLAN_2026-12.md §4.2. Every frame's outputs must match, bit for
//! bit, or within the node's ulp allowance. Writes `<vectors>/coverage.json`.
//!
//! Run: `LATCH_VECTORS=$PWD/native/vectors npm run test:unit`, then
//! `cargo test --manifest-path native/Cargo.toml -- --nocapture`.

mod common;

use common::net::RecordedNet;
use common::{
    Cmp, RecordedClock, RecordedDraws, compare, compare_within, holds_three, merge, recorded_locale, recorded_zone,
    vectors_dir,
};
use latch_core::errors::{CurrentError, ErrorEvent, ErrorEvents};
use latch_core::shared::SharedState;
use latch_core::three::Three;
use latch_core::three::describe::Ids;
use latch_core::{Ctx, EdgeState, Env, Outputs};
use latch_nodes::{Parity, Ported, find, ported};
use latch_value::Value;
use latch_value::tagged::{decode, decode_map};
use serde_json::{Value as J, json};
use std::collections::{BTreeMap, HashSet};
use std::fs;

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
    /// Cases of its own tests, which fake its library (`Ported::faked_tests`).
    faked: usize,
    /// Frames recorded for a node with no native executor.
    unported_frames: usize,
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

fn compare_outputs(expected: &J, got: &Outputs, p: &Ported) -> Result<Cmp, String> {
    let parity = p.parity;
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
        let c = match parity {
            // An engine's error message: V8's and QuickJS's wording differ, so only whether
            // there is one counts.
            _ if p.messages.contains(&k.as_str()) && matches!((e, &got[k]), (Value::Str(_), Value::Str(_))) => {
                Cmp::Exact
            }
            Parity::Relative(t) => compare_within(e, &got[k], t),
            _ => compare(e, &got[k], parity.ulps()),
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

    // LATCH_REPLAY_ONLY=a,b replays just those nodes (while working on them); the checks that
    // every node has vectors are skipped then.
    let only: Option<Vec<String>> =
        std::env::var("LATCH_REPLAY_ONLY").ok().map(|v| v.split(',').map(str::to_owned).collect());
    let mut nodes: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter(|e| only.as_ref().is_none_or(|o| o.iter().any(|n| e.file_name() == n.as_str())))
        .collect();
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
            let zone = recorded_zone(&doc);
            let locale = recorded_locale(&doc);
            st.files += 1;
            let cases = doc["cases"].as_array().cloned().unwrap_or_default();
            let Some(p) = ported else {
                st.unported_frames += cases.iter().map(|c| c["frames"].as_array().map_or(0, Vec::len)).sum::<usize>();
                continue;
            };
            // Its unit tests fake the library it runs on: nothing of the real one to compare.
            if p.faked_tests.is_some() && !source.starts_with("tests/unit/vectors/") {
                st.faked += cases.len();
                continue;
            }
            // The modules' canvases the file's cases have made (see `RecordedNet::modules_made`).
            let mut modules_made = HashSet::new();
            for case in &cases {
                st.cases += 1;
                // Checked by the whole-flow recordings (flows.rs asserts one runs it).
                if p.by_flows.is_some() {
                    continue;
                }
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
                // And a fresh network: net.test.ts resets its fake for each story.
                let mut net = RecordedNet::default();
                net.modules_made = std::mem::take(&mut modules_made);
                // A node that runs first in each frame: a CONDUYT Board feeding this one, or one
                // that only changes what's shared (a Bellows Tuning before an instrument).
                let mut companion: Option<(Box<dyn latch_core::Node>, EdgeState)> = None;
                // The node's overrides (`setOverride`), as net.test.ts leaves them: held across
                // the case's frames, read only by a node asking for them (`getOverrides`; the
                // runner doesn't lay them on the controls), and never committed (with no flow
                // store, `commitControls` fails quietly there). The engine's own commit is
                // latch-core's `a_node_sets_clears_and_commits_its_own_overrides`.
                let mut held = latch_value::Map::new();
                // three.js objects as the case numbers them (threeDescribe.ts's ids).
                let mut three_ids = Ids::default();
                // The last frame's inputs and controls, for what a frame gives again (`same`).
                let mut last: Option<(latch_value::Map, latch_value::Map)> = None;
                // The three.js objects the recording gave it (the rest are the node's own).
                let mut given = HashSet::new();
                for (fi, frame) in case["frames"].as_array().unwrap().iter().enumerate() {
                    st.frames += 1;
                    let mut inputs = decode_map(&frame["inputs"]).unwrap();
                    // A three.js object given: made (or set again) as the recording describes it.
                    if frame["inputs"].to_string().contains("\"$three\"") {
                        let three = shared.get::<Three>();
                        let before: HashSet<u32> = three.item_ids().into_iter().collect();
                        for v in inputs.values_mut() {
                            *v = three.load_value(v, &mut three_ids).unwrap();
                        }
                        given.extend(three.item_ids().into_iter().filter(|i| !before.contains(i)));
                    }
                    let mut controls = decode_map(&frame["controls"]).unwrap();
                    // The very objects the last frame had (an equal copy isn't `Object.is` them).
                    if let (Some((li, lc)), Some(same)) = (&last, frame["same"].as_array()) {
                        for s in same.iter().filter_map(|s| s.as_str()) {
                            let (map, prev, port) = match s.split_once('.') {
                                Some(("inputs", p)) => (&mut inputs, li, p),
                                Some(("controls", p)) => (&mut controls, lc, p),
                                _ => panic!("same: {s}"),
                            };
                            if let Some(v) = prev.get(port) {
                                map.insert(port.into(), v.clone());
                            }
                        }
                    }
                    last = Some((inputs.clone(), controls.clone()));
                    let mut draws = RecordedDraws::new(&frame["random"]);
                    let mut clock = RecordedClock::new(frame).in_zone(&zone).in_locale(&locale);
                    let errors = recorded_errors(&frame["errors"]);
                    let node_id = case["nodeId"].as_str().unwrap_or("");
                    // Stopped and played again before the frame (net.test.ts's `stop`), once the
                    // timers due by then have fired: every node's state disposed, as the engine's
                    // stop() does, the shared state's included; what that did is this frame's.
                    // testNode's `stopNodes` then runs every GC with no node left, which the
                    // engine's stop() doesn't (a node's render target goes with that: `gfxFree`).
                    // The audio clock reads the frame's time from its start, Stop's teardown included
                    // (net.test.ts sets the fake's before stopping).
                    net.set_audio_time(num(&frame["t"]));
                    // bellows' clock timer, once a frame from its start (fakeAudio.ts `tickClocks`),
                    // after the timers due by then.
                    shared.frame_start(&mut net, num(&frame["t"]) * 1000.0);
                    if frame["stopped"] == json!(true) {
                        net.stop_dates(frame);
                        shared.between_frames(&mut net, num(&frame["t"]) * 1000.0);
                        node.dispose(&mut net);
                        if let Some((c, _)) = companion.as_mut() {
                            c.dispose(&mut net);
                        }
                        shared.dispose_all(&mut net);
                        shared.gc(&|_| false, &mut net);
                        // What is kept by place goes only if the story's flow lost the node
                        // (`resourceAlive` reads the flows store, which still holds it).
                        let flow = net.flow.clone();
                        shared.gc_places(&|f, n| flow.as_deref() == Some(f) && n == node_id, &mut net);
                        // Then Play: the engine's start hooks (`stopNodes`).
                        shared.on_start();
                        node = (p.create)();
                        edges = EdgeState::default();
                        held.clear();
                    }
                    // The node's button presses waiting for the frame (those it didn't take last
                    // frame are still waiting, and recorded again), and its actions run just
                    // before it (a button that does its work at once in the app: Choose
                    // interface…), which a native node takes as presses of the same name.
                    for p in frame["presses"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .chain(frame["actions"].as_array().into_iter().flatten())
                    {
                        edges.press(p.as_str().expect("a press is a button's name"));
                    }
                    net.apply(frame);
                    let mut fed: Option<String> = None;
                    if let Some(c) = frame.get("companion") {
                        let ty = c["node"].as_str().unwrap();
                        let (node, edges) = companion.get_or_insert_with(|| {
                            ((find(ty).unwrap_or_else(|| panic!("{ty} isn't ported")).create)(), EdgeState::default())
                        });
                        let none = latch_value::Map::new();
                        let ccontrols = decode_map(&c["controls"]).unwrap();
                        let env = Env {
                            delta_time: num(&frame["dt"]),
                            total_time: num(&frame["t"]),
                            frame_count: num(&frame["frame"]),
                            random: &mut draws,
                            clock: &mut clock,
                            errors: &errors,
                            shared: &mut shared,
                            net: &mut net,
                        };
                        let mut ctx = Ctx::running(c["id"].as_str().unwrap(), &none, &ccontrols, None, edges, env);
                        let device = match node.run(&mut ctx) {
                            Ok(out) => out.get("device").cloned().unwrap_or(Value::Undefined),
                            Err(e) => panic!("{ty} (companion) failed: {e:?}"),
                        };
                        // A Board's output is wired into `board`: the input as recorded, a handle
                        // of the same kind, or null.
                        if ty == "conduyt-board" {
                            let recorded = inputs.get("board").cloned().unwrap_or(Value::Undefined);
                            if matches!(compare(&recorded, &device, 0), Cmp::Diff) {
                                fed = Some(format!("the companion gave {device:?}, recorded {recorded:?}"));
                            }
                            inputs.insert("board".into(), device);
                        }
                    }
                    // The flow holding the node, as the story set the flows store (none: not reached).
                    let flow = net.flow.clone();
                    // A story run with the engine's frame hooks (`hooks`): `beginFrame` before the
                    // node, `endFrame` once its outputs are described.
                    let hooks = frame["hooks"] == json!(true);
                    if hooks {
                        shared.begin_frame();
                    }
                    let env = Env {
                        delta_time: num(&frame["dt"]),
                        total_time: num(&frame["t"]),
                        frame_count: num(&frame["frame"]),
                        random: &mut draws,
                        clock: &mut clock,
                        errors: &errors,
                        shared: &mut shared,
                        net: &mut net,
                    };
                    let overrides = (!held.is_empty()).then_some(&held);
                    let place = flow.as_deref().map(|f| (f, node_id));
                    // Its output ports with a wire, as the story said (`wired`).
                    let wired: Vec<String> = frame["wired"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|p| p.as_str().expect("a port id").to_owned())
                        .collect();
                    let mut ctx =
                        Ctx::running(node_id, &inputs, &controls, overrides, &mut edges, env).at(place).wired(&wired);
                    let got = node.run(&mut ctx);
                    // Only the node's own overrides: a case runs no other node, and no flow to write.
                    for r in ctx.take_requests() {
                        match r {
                            latch_core::Request::SetOverride { node, control, value } if node == node_id => {
                                held.insert(control, value);
                            }
                            latch_core::Request::ClearOverride { node, control } if node == node_id => {
                                held.shift_remove(&control);
                            }
                            _ => {}
                        }
                    }
                    // What its promises finish, settled within the frame as the stories settle them.
                    node.after_frame(&mut net);
                    shared.after_frame(&mut net);
                    // What it put out, three.js objects described as the recorder describes them.
                    let got = got.map(|out| {
                        if !out.values().any(holds_three) {
                            return out;
                        }
                        let three = shared.get::<Three>();
                        out.iter().map(|(k, v)| (k.clone(), three.describe_value(v, &mut three_ids))).collect()
                    });
                    let place = || {
                        format!(
                            "{id} | {source} | {} | {} frame {fi}",
                            case["test"].as_str().unwrap_or(""),
                            case["nodeId"].as_str().unwrap_or("")
                        )
                    };
                    let outcome = match (frame.get("error"), &got) {
                        // The same message: it is what the node's error badge shows. (Opaque cases,
                        // whose frames hold the recorder's `opaque:` note, were skipped above.)
                        (Some(J::String(e)), Err(g)) if *e == g.0 => Ok(Cmp::Exact),
                        (Some(e), Err(g)) => Err(format!("expected the error {e}, got {:?}", g.0)),
                        (Some(e), Ok(out)) => Err(format!("expected an error ({e}), got {out:?}")),
                        (None, Err(e)) => Err(format!("unexpected error {e:?}")),
                        (None, Ok(out)) => compare_outputs(&frame["out"], out, p),
                    };
                    let calls = net.compare_calls(frame, p.parity);
                    if hooks {
                        shared.end_frame();
                    }
                    let outcome = match fed.or_else(|| draws.mismatch()).or_else(|| clock.mismatch()) {
                        Some(m) => Err(m),
                        None => match (outcome, calls) {
                            (Err(m), _) | (_, Err(m)) => Err(m),
                            (Ok(a), Ok(b)) => Ok(merge([a, b].into_iter())),
                        },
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
                    // A recorded error doesn't end the case (the engine runs the node again next
                    // frame, and the grid records what it does); an error the TypeScript side
                    // didn't have does, as the rest would only repeat it.
                    if got.is_err() && frame.get("error").is_none() {
                        break;
                    }
                }
                // Stop lets go of every three.js object the node made (`dispose3DNode`): what is
                // left is a leak the app doesn't have (what a module keeps, it keeps there too).
                node.dispose(&mut net);
                shared.dispose_all(&mut net);
                modules_made = std::mem::take(&mut net.modules_made);
                if let Some(three) = shared.peek::<Three>() {
                    let kept = three.module_items();
                    let left: Vec<String> = three
                        .item_ids()
                        .into_iter()
                        .filter(|i| !given.contains(i) && !kept.contains(i))
                        .filter_map(|i| three.get(i).map(|it| it.kind.to_string()))
                        .collect();
                    if !left.is_empty() {
                        st.mismatched += 1;
                        failures.push(format!("{id} case {}: Stop left what the node made: {left:?}", st.cases));
                    }
                }
            }
        }
    }

    // The coverage report (§4.5): what the planner's "has a native executor" flag will read.
    let report: serde_json::Map<String, J> = stats
        .iter()
        .map(|(id, s)| {
            let ulps = find(id).map(|p| p.parity.ulps());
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

    if !failures.is_empty() {
        let shown: Vec<&String> = failures.iter().take(30).collect();
        panic!(
            "{} frames differ from TypeScript:\n{}",
            failures.len(),
            shown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n")
        );
    }
    if only.is_some() {
        return;
    }
    for p in ported().filter(|p| p.by_flows.is_none()) {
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
}
