//! A host that runs some nodes itself (the browser app, its TypeScript executors) drives the frame
//! through `begin_frame`, `resume`, `give` and `end_frame`. Every flow in `native/flows/` runs here
//! twice: on the native registry, and with the math, logic and string nodes made foreign, each run
//! by this test between `resume` and `give` on its own executor. Every node's outputs and badge
//! must be the same, frame by frame: the engine's paths (special outputs, subflows, rebuilds in
//! the middle of a frame, errors) are the same whichever side runs a node.

use latch_core::engine::{Call, Engine, Turn};
use latch_core::errors::ErrorEvents;
use latch_core::flow::Flow;
use latch_core::net::NoNet;
use latch_core::registry::Ported;
use latch_core::shared::SharedState;
use latch_core::{Clock, Ctx, EdgeState, Env, Foreign, Node, NodeError, Outputs, Rng};
use std::collections::HashMap;
use std::path::PathBuf;

/// A clock reading only the frame's time, so both runs read the same.
struct Fixed(f64);

impl Clock for Fixed {
    fn frame(&mut self, now_ms: f64) {
        self.0 = now_ms;
    }
    fn date_now(&mut self) -> f64 {
        1_766_000_000_000.0 + self.0.floor()
    }
    fn performance_now(&mut self) -> f64 {
        self.0
    }
}

/// The types made foreign: math, logic and string, but those that draw random numbers or read
/// the engine's error events (a foreign node's host has its own).
fn foreign_types() -> Vec<&'static str> {
    let cats: [&[&[Ported]]; 3] =
        [latch_nodes_pure::math::NODES, latch_nodes_pure::logic::NODES, latch_nodes_pure::string::NODES];
    cats.iter()
        .flat_map(|c| c.iter())
        .flat_map(|f| f.iter())
        .map(|p| p.id)
        .filter(|id| !matches!(*id, "random" | "chance" | "catch-errors"))
        .collect()
}

/// What runs the foreign nodes: each node's own executor and trigger edges, kept by id.
#[derive(Default)]
struct Host {
    nodes: HashMap<String, (Box<dyn Node>, EdgeState)>,
    calls: usize,
}

impl Host {
    fn run(&mut self, c: &Call) -> Result<Outputs, NodeError> {
        self.calls += 1;
        let (node, edges) = self
            .nodes
            .entry(c.node.clone())
            .or_insert_with(|| (latch_nodes::create(&c.ty).expect("a native executor"), EdgeState::default()));
        let (mut rng, mut clock, events, mut shared) =
            (Rng::new(1), Fixed(0.0), ErrorEvents::new(), SharedState::new());
        let env = Env {
            delta_time: c.delta_time,
            total_time: c.total_time,
            frame_count: c.frame_count,
            random: &mut rng,
            clock: &mut clock,
            errors: &events,
            shared: &mut shared,
            net: &mut NoNet,
        };
        let mut ctx = Ctx::running(&c.node, &c.inputs, &c.controls, c.overrides.as_ref(), edges, env).wired(&c.wired);
        node.run(&mut ctx)
    }
}

fn engine(flow: &Flow, subflows: &[Flow], foreign: &[&str]) -> Option<Engine> {
    let mut r = latch_nodes::registry();
    for ty in foreign {
        r.add(*ty, || Box::new(Foreign));
    }
    let mut e = Engine::with_subflows(flow, subflows, r).ok()?;
    e.set_clock(Box::new(Fixed(0.0)));
    e.set_random(Box::new(Rng::new(7)));
    Some(e)
}

fn shown(e: &Engine, id: &str) -> String {
    format!("{:?} {:?}", e.outputs(id), e.last_error(id))
}

#[test]
fn a_host_running_some_nodes_gets_what_the_engine_gets() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../flows");
    let foreign = foreign_types();
    let (mut flows, mut calls) = (0, 0);
    let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).collect();
    files.sort();
    for path in files.into_iter().filter(|p| p.extension().is_some_and(|x| x == "latch")) {
        let text = std::fs::read_to_string(&path).unwrap();
        let Ok((flow, subflows)) = Flow::parse_text(&text).and_then(|d| Flow::from_file(&d)) else { continue };
        let (Some(mut native), Some(mut hosted)) = (engine(&flow, &subflows, &[]), engine(&flow, &subflows, &foreign))
        else {
            continue;
        };
        let mut host = Host::default();
        native.start(1000.0);
        hosted.start(1000.0);
        for f in 0..90 {
            let now = 1000.0 + f as f64 * 16.0 + if f % 7 == 3 { 9.5 } else { 0.0 };
            native.frame(now);
            hosted.begin_frame(now);
            while let Some(turn) = hosted.resume() {
                let Turn::Foreign(call) = turn else { panic!("nothing here waits") };
                let result = host.run(&call);
                hosted.give(result);
            }
            hosted.end_frame();
            for id in native.visible().map(str::to_owned).collect::<Vec<_>>() {
                assert_eq!(shown(&native, &id), shown(&hosted, &id), "{} frame {f}, node {id}", path.display());
            }
        }
        flows += 1;
        calls += host.calls;
    }
    assert!(flows >= 20, "{flows} flows ran");
    assert!(calls > 1000, "{calls} foreign calls");
}
