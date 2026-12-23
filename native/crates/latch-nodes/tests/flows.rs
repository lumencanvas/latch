//! Replay whole flows (tests/unit/vectors/flows.test.ts) through `latch_core::engine::Engine`:
//! the same document, the same clock readings, every node's outputs compared every frame. This is
//! N1's check that the core runs a graph as `ExecutionEngine` does (order, wires, coercion,
//! defaults, blank controls, loops, nodes that throw).

mod common;

use common::{
    Cmp, DRIFT, RecordedDraws, compare, compare_within, holds_three, merge, recorded_locale, recorded_zone, vectors_dir,
};
use latch_core::RandomSource;
use latch_core::engine::Engine;
use latch_core::flow::Flow;
use latch_core::three::Three;
use latch_core::three::describe::Ids;
use latch_nodes::{BusEnd, Parity, create, find};
use latch_value::tagged::decode_map;
use serde_json::Value as J;
use std::collections::HashMap;
use std::fs;
use std::sync::{Arc, Mutex};

#[test]
fn replay_flows() {
    let Some(dir) = vectors_dir() else { return };
    let flows = dir.join("_flows");
    let mut files: Vec<_> = fs::read_dir(&flows)
        .unwrap_or_else(|e| panic!("{}: {e}", flows.display()))
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    assert!(!files.is_empty(), "no flow vectors in {}", flows.display());
    // `LATCH_FLOWS_ONLY=a,b`: replay just those flows (by name), skipping the check that every
    // flow-checked type ran.
    let only: Option<Vec<String>> =
        std::env::var("LATCH_FLOWS_ONLY").ok().map(|v| v.split(',').map(str::to_owned).collect());
    if let Some(only) = &only {
        files.retain(|p| p.file_stem().and_then(|s| s.to_str()).is_some_and(|s| only.iter().any(|o| o == s)));
        assert!(!files.is_empty(), "LATCH_FLOWS_ONLY matches no flow in {}", flows.display());
    }

    let mut failures = Vec::new();
    // Every node type some recorded flow runs.
    let mut types_run = std::collections::HashSet::new();
    println!();
    for file in &files {
        let rec: J = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
        let name = rec["name"].as_str().unwrap_or("?");
        let (flow, subflows) = Flow::from_file(&rec["doc"]).unwrap_or_else(|e| panic!("{name}: {e}"));
        types_run.extend(flow.nodes.iter().chain(subflows.iter().flat_map(|f| &f.nodes)).map(|n| n.ty.clone()));
        let mut engine = Engine::with_subflows(&flow, &subflows, create).unwrap_or_else(|e| panic!("{name}: {e}"));
        // The renderer's bookkeeping, nothing scripted: texture names as the recorder's fake gives
        // them, kept across Stop and Play.
        // The site's own files, for three's loaders (a model's): public/, as the recorder answers
        // them.
        let mut net = common::net::RecordedNet::default();
        net.site = Some(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../public"));
        net.flow_scene();
        let store_settled = std::sync::Arc::clone(&net.flow_store_settled);
        let flow_date = std::sync::Arc::clone(&net.flow_date_bits);
        let date_origin = rec["dateOrigin"].as_f64().unwrap_or(0.0);
        engine.set_net(Box::new(net));
        if let Some(origin) = rec["dateOrigin"].as_f64() {
            engine.set_clock(Box::new(FlowClock {
                origin,
                frame_ms: 0.0,
                zone: recorded_zone(&rec),
                locale: recorded_locale(&rec),
            }));
        }
        let missing = engine.missing_executors();
        assert!(missing.is_empty(), "{name} uses types with no native executor: {missing:?}");
        let mut tol = Tolerances::of(&engine, None);
        let (mut values, mut exact, mut within, mut differ) = (0usize, 0usize, 0usize, 0usize);
        let (mut badges, mut badges_differ) = (0usize, 0usize);
        let frames = rec["frames"].as_array().unwrap();
        // The browser run's random numbers, frame by frame, in the order its nodes drew them.
        let draws = Arc::new(Mutex::new(RecordedDraws::default()));
        // three.js objects numbered as the recorder numbers them: from 1 for the flow, in the
        // order its outputs are written.
        let mut three_ids = Ids::default();
        engine.set_random(Box::new(SharedDraws(Arc::clone(&draws))));
        for (fi, frame) in frames.iter().enumerate() {
            *draws.lock().unwrap() = RecordedDraws::new(&frame["random"]);
            // `Date.now()` as the frame begins: what lands then reads it.
            let at = (date_origin + frame["now"].as_f64().unwrap()).floor();
            flow_date.store(at.to_bits(), std::sync::atomic::Ordering::Relaxed);
            // Store reads the recorder's (absent) database has failed by this frame.
            if let Some(n) = frame["storeSettled"].as_u64() {
                store_settled.store(n as usize, std::sync::atomic::Ordering::Relaxed);
            }
            // Overrides the browser run set or cleared, and Stop/Play, before this frame.
            for step in frame["script"].as_array().map(Vec::as_slice).unwrap_or_default() {
                match Step::parse(step).unwrap_or_else(|e| panic!("{name} frame {fi}: {e}")) {
                    Step::Set(node, control, value) => engine.set_override(&node, &control, value),
                    Step::Clear(node, control) => match control {
                        Clears::All => engine.clear_override(&node, None),
                        Clears::One(c) => engine.clear_override(&node, Some(&c)),
                        Clears::Nothing => {}
                    },
                    Step::ClearAll => engine.clear_all_overrides(),
                    Step::Graph(doc) => {
                        // The running flow edited; the subflows stay as the store has them.
                        let (next, _) = Flow::from_file(&doc).unwrap_or_else(|e| panic!("{name} frame {fi}: {e}"));
                        engine.update_flow(&next).unwrap_or_else(|e| panic!("{name} frame {fi}: {e}"));
                        tol = Tolerances::of(&engine, Some(&tol));
                    }
                    Step::Restart => {
                        engine.stop();
                        engine.start(frame["now"].as_f64().unwrap());
                    }
                }
            }
            engine.frame(frame["now"].as_f64().unwrap());
            if let Some(m) = draws.lock().unwrap().mismatch() {
                failures.push(format!("{name} frame {fi}: {m}"));
            }
            // Each recorded node's error badge: the one recorded, or none.
            for id in frame["outputs"].as_object().unwrap().keys() {
                let expected = frame["errors"][id].as_str();
                let got = engine.last_error(id);
                badges += 1;
                if expected != got {
                    badges_differ += 1;
                    failures.push(format!("{name} frame {fi} {id}: error {expected:?}, got {got:?}"));
                }
            }
            for (id, expected) in frame["outputs"].as_object().unwrap() {
                // Its three.js objects described as the recorder describes them.
                let described = engine.outputs(id).filter(|o| o.values().any(holds_three)).map(|o| {
                    let three = engine.shared::<Three>().expect("a three.js object is in the store");
                    o.iter()
                        .map(|(k, v)| (k.clone(), three.describe_value(v, &mut three_ids)))
                        .collect::<latch_core::Outputs>()
                });
                let got = described.as_ref().or(engine.outputs(id));
                let outcome = match (expected, got) {
                    (J::Null, None) => Cmp::Exact,
                    (J::Null, Some(g)) => {
                        failures.push(format!("{name} frame {fi} {id}: expected no outputs, got {g:?}"));
                        Cmp::Diff
                    }
                    (e, None) => {
                        failures.push(format!("{name} frame {fi} {id}: expected {e}, got no outputs"));
                        Cmp::Diff
                    }
                    (e, Some(g)) => {
                        let e = decode_map(e).unwrap();
                        let mut keys_e: Vec<_> = e.keys().collect();
                        let mut keys_g: Vec<_> = g.keys().collect();
                        keys_e.sort();
                        keys_g.sort();
                        if keys_e != keys_g {
                            failures.push(format!("{name} frame {fi} {id}: ports {keys_e:?} vs {keys_g:?}"));
                            Cmp::Diff
                        } else {
                            let c = merge(e.iter().map(|(k, v)| tol.cmp(v, &g[k], id, k)));
                            if matches!(c, Cmp::Diff) {
                                failures.push(format!("{name} frame {fi} {id}: expected {e:?}, got {g:?}"));
                            }
                            c
                        }
                    }
                };
                values += 1;
                // `LATCH_FLOWS_DEBUG=<flow>`: where each value within tolerance (not exact) differs.
                if matches!(outcome, Cmp::Ulps(_))
                    && std::env::var_os("LATCH_FLOWS_DEBUG").is_some_and(|f| f == name)
                    && let (Ok(e), Some(g)) = (decode_map(expected), got)
                {
                    let mut out = Vec::new();
                    for (k, v) in e.iter() {
                        if let Some(w) = g.get(k) {
                            drifts(v, w, k.clone(), &mut out);
                        }
                    }
                    eprintln!("drift {name} frame {fi} {id}: {}", out.join("; "));
                }
                match outcome {
                    Cmp::Exact => exact += 1,
                    Cmp::Ulps(_) => within += 1,
                    Cmp::Diff => differ += 1,
                }
            }
        }
        println!(
            "flow {name:<20} {} frames, {values} node outputs: {exact} exact, {within} within tolerance ({} nodes downstream of one), {differ} differ; {badges} error badges, {badges_differ} differ; on a loop: {:?}",
            frames.len(),
            tol.loose.len(),
            engine.on_a_loop()
        );
    }
    if !failures.is_empty() {
        panic!(
            "{} node outputs or error badges differ:\n{}",
            failures.len(),
            failures.iter().take(30).cloned().collect::<Vec<_>>().join("\n")
        );
    }
    if only.is_some() {
        return;
    }
    for p in latch_nodes::ported().filter(|p| p.by_flows.is_some()) {
        assert!(types_run.contains(p.id), "no recorded flow runs {}, which only flows check", p.id);
    }
}

/// What a `clearOverride(node, control)` clears: no control clears all the node's; a control that
/// isn't a string matches no key, so clears nothing.
enum Clears {
    All,
    One(String),
    Nothing,
}

/// One script step before a frame, as tests/unit/vectors/flows.test.ts records it (its
/// `RecordedStep`: the `.latch` file's `testScript` shape, without the frame).
enum Step {
    Set(String, String, latch_value::Value),
    Clear(String, Clears),
    ClearAll,
    Restart,
    /// The edited flow document, as the load normalized it.
    Graph(J),
}

impl Step {
    /// Strict: one key naming a known step, with exactly its arguments.
    fn parse(j: &J) -> Result<Step, String> {
        let bad = || format!("not a script step: {j}");
        let (key, args) = match j.as_object() {
            Some(o) if o.len() == 1 => o.iter().next().unwrap(),
            _ => return Err(bad()),
        };
        let list = args.as_array().map(Vec::as_slice);
        let text = |v: &J| v.as_str().map(str::to_owned).ok_or_else(bad);
        Ok(match (key.as_str(), list) {
            ("set", Some([node, control, value])) => Step::Set(
                text(node)?,
                text(control)?,
                latch_value::tagged::decode(value).map_err(|e| format!("{}: {e}", bad()))?,
            ),
            ("clear", Some([node])) => Step::Clear(text(node)?, Clears::All),
            ("clear", Some([node, control])) => Step::Clear(
                text(node)?,
                match control {
                    J::Null => Clears::All,
                    J::String(c) => Clears::One(c.clone()),
                    _ => Clears::Nothing,
                },
            ),
            ("clearAll", _) if *args == J::Bool(true) => Step::ClearAll,
            ("restart", _) if *args == J::Bool(true) => Step::Restart,
            ("graph", _) if args.is_object() => Step::Graph(args.clone()),
            _ => return Err(bad()),
        })
    }
}

/// The paths at which two values' numbers aren't the same bits, with both numbers.
fn drifts(e: &latch_value::Value, g: &latch_value::Value, at: String, out: &mut Vec<String>) {
    use latch_value::Value as V;
    match (e, g) {
        (V::Num(x), V::Num(y)) if x.to_bits() != y.to_bits() && !(x.is_nan() && y.is_nan()) => {
            out.push(format!("{at}: {x:?} vs {y:?}"));
        }
        (V::Array(xs), V::Array(ys)) => {
            for (i, (x, y)) in xs.iter().zip(ys.iter()).enumerate() {
                drifts(x, y, format!("{at}[{i}]"), out);
            }
        }
        (V::Object(xs), V::Object(ys)) => {
            for (k, x) in xs.iter() {
                if let Some(y) = ys.get(k) {
                    drifts(x, y, format!("{at}.{k}"), out);
                }
            }
        }
        _ => {}
    }
}

/// How each node's outputs are compared: exactly, within its ulp allowance, or within a tolerance
/// downstream of a node with one.
struct Tolerances {
    types: HashMap<String, String>,
    loose: HashMap<String, f64>,
}

impl Tolerances {
    /// For the engine's graph. After an edit, `before` keeps its loosened nodes loose: a drifted
    /// value lives on in a node's state after the wire that brought it is gone.
    fn of(engine: &Engine, before: Option<&Tolerances>) -> Tolerances {
        let types: HashMap<String, String> = engine.nodes().map(|(i, t)| (i.to_owned(), t.to_owned())).collect();
        // A node with an ulp allowance (or a tolerance) loosens the comparison only for itself and
        // what its outputs reach: a last-bit difference in `sin` spreads downstream, nowhere else.
        let seed = |ty: &str| match find(ty).map(|p| p.parity) {
            Some(Parity::Relative(t)) => Some(t.max(DRIFT)),
            Some(Parity::Ulps(_)) => Some(DRIFT),
            _ => None,
        };
        let mut loose = downstream_tolerance(engine, seed);
        // Only where the id still has its type: an id reused by an unrelated node starts exact.
        for (id, &t) in before.map(|b| &b.loose).into_iter().flatten() {
            if before.and_then(|b| b.types.get(id)) != types.get(id) {
                continue;
            }
            let e = loose.entry(id.clone()).or_insert(t);
            *e = e.max(t);
        }
        Tolerances { types, loose }
    }

    fn cmp(&self, e: &latch_value::Value, g: &latch_value::Value, id: &str, port: &str) -> Cmp {
        use latch_value::Value::Str;
        // An engine's error message (a code node's): only whether there is one counts.
        let ported = self.types.get(id).and_then(|t| find(t));
        if ported.is_some_and(|p| p.messages.contains(&port)) && matches!((e, g), (Str(_), Str(_))) {
            return Cmp::Exact;
        }
        match self.loose.get(id) {
            Some(&t) => compare_within(e, g, t),
            None => compare(e, g, self.types.get(id).and_then(|t| find(t)).map_or(0, |p| p.parity.ulps())),
        }
    }
}

/// Each node's tolerance: the largest of the seeds upstream of it (itself included), following
/// wires (and back up an object wire into a node that changes that object in place); nodes with no seed upstream are absent (compared exactly). A value also travels from
/// every Send to every Receive by the message bus. Channels can change at run time (an override),
/// so any Send counts as feeding any Receive: a Receive loosens only when some Send already has.
fn downstream_tolerance(engine: &Engine, seed: impl Fn(&str) -> Option<f64>) -> HashMap<String, f64> {
    let mut next: HashMap<&str, Vec<&str>> = HashMap::new();
    for (s, t) in engine.wires() {
        next.entry(s).or_default().push(t);
    }
    let end = |ty: &str| find(ty).and_then(|p| p.bus);
    let receivers: Vec<&str> =
        engine.nodes().filter(|&(_, t)| end(t) == Some(BusEnd::Receives)).map(|(id, _)| id).collect();
    for (id, _) in engine.nodes().filter(|&(_, t)| end(t) == Some(BusEnd::Sends)) {
        next.entry(id).or_default().extend(&receivers);
    }
    // A node that changes the object it is handed in place changes what the nodes before it on
    // that wire show (they output the same object): its drift reaches them too.
    let types: HashMap<&str, &str> = engine.nodes().collect();
    for (s, t, port) in engine.wires_to_ports() {
        if types.get(t).and_then(|ty| find(ty)).and_then(|p| p.changes_input) == Some(port) {
            next.entry(t).or_default().push(s);
        }
    }
    let mut out: HashMap<String, f64> = HashMap::new();
    let mut queue: Vec<(&str, f64)> = engine.nodes().filter_map(|(id, ty)| Some((id, seed(ty)?))).collect();
    while let Some((id, t)) = queue.pop() {
        if out.get(id).is_some_and(|&have| have >= t) {
            continue;
        }
        out.insert(id.to_owned(), t);
        for &n in next.get(id).map(Vec::as_slice).unwrap_or_default() {
            queue.push((n, t));
        }
    }
    out
}

/// The engine owns its random source; this lets the test reload it every frame.
struct SharedDraws(Arc<Mutex<RecordedDraws>>);

impl RandomSource for SharedDraws {
    fn next_f64(&mut self) -> f64 {
        self.0.lock().unwrap().next_f64()
    }
}

#[test]
fn script_steps_parse_strictly() {
    use serde_json::json;
    for ok in [
        json!({"set": ["n", "c", 1]}),
        json!({"clear": ["n"]}),
        json!({"clear": ["n", 3]}),
        json!({"clearAll": true}),
        json!({"restart": true}),
        json!({"graph": {}}),
    ] {
        assert!(Step::parse(&ok).is_ok(), "{ok}");
    }
    for bad in [
        json!(["set", "n", "c", 1]),
        json!({"set": ["n", "c"]}),
        json!({"set": [1, "c", 1]}),
        json!({"clear": []}),
        json!({"clearAll": false}),
        json!({"restart": true, "clearAll": true}),
        json!({"reboot": true}),
        json!({"graph": []}),
    ] {
        assert!(Step::parse(&bad).is_err(), "{bad}");
    }
}

/// The flow recorder's clock: `performance.now()` is the frame's reading, and `Date.now()` the
/// recording's origin plus it, rounded down, in the zone it was recorded in.
struct FlowClock {
    origin: f64,
    frame_ms: f64,
    zone: latch_core::TimeZone,
    locale: String,
}

impl latch_core::Clock for FlowClock {
    fn frame(&mut self, now_ms: f64) {
        self.frame_ms = now_ms;
    }
    fn date_now(&mut self) -> f64 {
        (self.origin + self.frame_ms).floor()
    }
    fn performance_now(&mut self) -> f64 {
        self.frame_ms
    }
    fn time_zone(&self) -> &latch_core::TimeZone {
        &self.zone
    }
    fn locale(&self) -> &str {
        &self.locale
    }
}
