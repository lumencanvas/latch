//! `latch`: run a LATCH flow headless.
//!
//! ```text
//! latch check <flow.latch>                     what would run, what can't, and why
//! latch run <flow.latch> [--frames N] [--fps F] [--seed N] [--only id,id] [--allow-missing]
//! ```
//!
//! `run` prints one JSON line per frame: `{"frame":1,"t":0.016…,"outputs":{node:{port:value}}}`,
//! values written as `JSON.stringify` would write them, plus `"errors":{node:message}` for nodes
//! that threw that frame. The clock is simulated (frame k runs at k/fps seconds) and random nodes
//! draw from a generator seeded with `--seed` (0 by default), so a run is reproducible. Only
//! natively ported nodes run; `--allow-missing` runs a flow anyway, with the
//! other nodes producing nothing (as a node with no executor does in the app).

use latch_core::Rng;
use latch_core::engine::Engine;
use latch_core::flow::Flow;
use latch_value::{Map, Value, json};
use std::process::ExitCode;

const USAGE: &str = "usage:
  latch check <flow.latch>
  latch run <flow.latch> [--frames N] [--fps F] [--seed N] [--only id,id] [--allow-missing]";

struct RunArgs {
    frames: u64,
    fps: f64,
    seed: u64,
    only: Option<Vec<String>>,
    allow_missing: bool,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run_cli(&args) {
        Ok(code) => code,
        Err(msg) => {
            eprintln!("latch: {msg}");
            ExitCode::from(2)
        }
    }
}

fn run_cli(args: &[String]) -> Result<ExitCode, String> {
    let (Some(cmd), Some(path)) = (args.first(), args.get(1)) else {
        return Err(USAGE.into());
    };
    let (flow, subflows) = load(path)?;
    match cmd.as_str() {
        "check" => Ok(check(&flow, &subflows)),
        "run" => run(&flow, &subflows, &parse_run_args(&args[2..])?),
        _ => Err(USAGE.into()),
    }
}

/// The flow to run and the subflows saved with it.
fn load(path: &str) -> Result<(Flow, Vec<Flow>), String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let doc: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("{path}: not JSON: {e}"))?;
    Flow::from_file(&doc).map_err(|e| format!("{path}: {e}"))
}

fn parse_run_args(rest: &[String]) -> Result<RunArgs, String> {
    let mut out = RunArgs { frames: 60, fps: 60.0, seed: 0, only: None, allow_missing: false };
    let mut it = rest.iter();
    while let Some(flag) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--frames" => out.frames = value()?.parse().map_err(|_| "--frames takes a whole number")?,
            "--fps" => {
                out.fps = value()?.parse().map_err(|_| "--fps takes a number")?;
                if !(out.fps.is_finite() && out.fps > 0.0) {
                    return Err("--fps must be above 0".into());
                }
            }
            "--seed" => out.seed = value()?.parse().map_err(|_| "--seed takes a whole number")?,
            "--only" => out.only = Some(value()?.split(',').map(str::to_owned).collect()),
            "--allow-missing" => out.allow_missing = true,
            other => return Err(format!("unknown option {other}\n{USAGE}")),
        }
    }
    Ok(out)
}

fn check(flow: &Flow, subflows: &[Flow]) -> ExitCode {
    println!("{} ({}): {} nodes, {} wires", flow.name, flow.id, flow.nodes.len(), flow.edges.len());
    for s in subflows {
        println!("  subflow {} ({}): {} nodes, {} wires", s.name, s.id, s.nodes.len(), s.edges.len());
    }
    if !flow.dropped_edges.is_empty() {
        println!("  dropped wires (an end names no node): {}", flow.dropped_edges.join(", "));
    }
    let unknown: Vec<&str> = flow.node_types().into_iter().filter(|t| latch_defs::get(t).is_none()).collect();
    if !unknown.is_empty() {
        println!("  unknown node types: {}", unknown.join(", "));
    }
    let engine = match Engine::with_subflows(flow, subflows, latch_nodes_pure::registry()) {
        Ok(e) => e,
        Err(e) => {
            println!("  can't run: {e}");
            return ExitCode::FAILURE;
        }
    };
    let missing = engine.missing_executors();
    let looped = engine.on_a_loop();
    if !looped.is_empty() {
        println!("  never run (on a wiring loop, or after one): {}", looped.join(", "));
    }
    if missing.is_empty() {
        println!("  every node type runs natively");
        ExitCode::SUCCESS
    } else {
        println!("  not ported yet: {}", missing.join(", "));
        ExitCode::FAILURE
    }
}

fn run(flow: &Flow, subflows: &[Flow], args: &RunArgs) -> Result<ExitCode, String> {
    let mut engine = Engine::with_subflows(flow, subflows, latch_nodes_pure::registry())?;
    engine.set_random(Box::new(Rng::new(args.seed)));
    let missing = engine.missing_executors();
    if !missing.is_empty() && !args.allow_missing {
        return Err(format!(
            "these node types aren't ported yet: {} (--allow-missing runs the rest)",
            missing.join(", ")
        ));
    }
    if let Some(only) = &args.only {
        if let Some(bad) = only.iter().find(|id| engine.nodes().all(|(n, _)| n != id.as_str())) {
            return Err(format!("--only: no node {bad} in the flow"));
        }
    }
    let ids: Vec<String> = engine
        .nodes()
        .map(|(id, _)| id.to_owned())
        .filter(|id| args.only.as_ref().is_none_or(|o| o.contains(id)))
        .collect();
    let mut stdout = std::io::stdout().lock();
    engine.start(0.0);
    for k in 1..=args.frames {
        let now_ms = k as f64 * 1000.0 / args.fps;
        engine.frame(now_ms);
        let mut outputs = Map::new();
        let mut errors = Map::new();
        for id in &ids {
            if let Some(o) = engine.outputs(id) {
                outputs.insert(id.clone(), Value::object(o.clone()));
            }
            if let Some(e) = engine.last_error(id) {
                errors.insert(id.clone(), Value::from(e));
            }
        }
        let mut line = Map::new();
        line.insert("frame".into(), Value::Num(k as f64));
        line.insert("t".into(), Value::Num(now_ms / 1000.0));
        line.insert("outputs".into(), Value::object(outputs));
        if !errors.is_empty() {
            line.insert("errors".into(), Value::object(errors));
        }
        let text = json::stringify(&Value::object(line)).expect("an object always stringifies");
        use std::io::Write;
        if writeln!(stdout, "{text}").is_err() {
            break; // the reader went away (`| head`)
        }
    }
    Ok(ExitCode::SUCCESS)
}
