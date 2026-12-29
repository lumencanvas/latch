//! Rust nodes run one at a time, without an engine: the caller is the runner, and gives a node
//! what a frame of a flow would (its inputs, controls, timing, presses).
//!
//! Two callers: an engine that isn't this one but wants some of its nodes in Rust, and the tests,
//! which run each node's recorded stories on its Rust executor behind the page's host
//! (`tests/helpers/coreNode.ts`) as they run them on its TypeScript one.
//!
//! What the nodes share (the message bus, a connection pool) is this runner's, not a [`crate::Core`]'s.
//! The values handed across are kept by the same bridge, so a page runs one or the other.

use crate::bridge::{self, map_from_js, map_to_js, to_js};
use crate::page_net::{PageHost, PageNet};
use crate::{PageClock, PageRandom, error, log_panics, nodes, page_clock, set};
use js_sys::{Array, Object, Reflect};
use latch_core::errors::{CurrentError, ErrorEvent, ErrorEvents};
use latch_core::host::SceneHost;
use latch_core::net::Net;
use latch_core::registry::{Executors, Registry};
use latch_core::shared::SharedState;
use latch_core::three::Three;
use latch_core::trigger::EdgeState;
use latch_core::{Ctx, Env, Node, Request};
use latch_value::{Map, Value};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

/// A node's executor and what the runner keeps for it between frames.
struct Held {
    node: Box<dyn Node>,
    edges: EdgeState,
    /// Its last inputs and outputs: what the bridge must keep the page's objects for.
    values: Vec<Value>,
}

#[wasm_bindgen]
pub struct NodeRunner {
    nodes: HashMap<(String, String), Held>,
    registry: Registry,
    shared: SharedState,
    net: PageNet,
    clock: PageClock,
}

fn get(o: &JsValue, k: &str) -> JsValue {
    Reflect::get(o, &JsValue::from_str(k)).unwrap_or(JsValue::UNDEFINED)
}

fn num(o: &JsValue, k: &str) -> f64 {
    get(o, k).as_f64().unwrap_or(0.0)
}

fn text(o: &JsValue, k: &str) -> String {
    get(o, k).as_string().unwrap_or_default()
}

fn strings(v: &JsValue) -> Vec<String> {
    if v.is_object() { Array::from(v).iter().filter_map(|s| s.as_string()).collect() } else { Vec::new() }
}

/// `{ runStart, recent: [{ seq, nodeId, node, type, message }], current: [[id, { message, node, type }]] }`.
fn error_events(e: &JsValue) -> ErrorEvents {
    if !e.is_object() {
        return ErrorEvents::new();
    }
    let recent = Array::from(&get(e, "recent"))
        .iter()
        .map(|x| ErrorEvent {
            seq: num(&x, "seq") as u64,
            node_id: text(&x, "nodeId"),
            node: text(&x, "node"),
            ty: text(&x, "type"),
            message: get(&x, "message").as_string(),
        })
        .collect();
    let current = Array::from(&get(e, "current"))
        .iter()
        .map(|x| {
            let x = Array::from(&x);
            let c = x.get(1);
            let error = CurrentError { message: text(&c, "message"), node: text(&c, "node"), ty: text(&c, "type") };
            (x.get(0).as_string().unwrap_or_default(), error)
        })
        .collect();
    ErrorEvents::from_parts(num(e, "runStart") as u64, recent, current)
}

/// What a node asked of its runner, as the page's own functions take it.
fn request_to_js(r: &Request, node: &str) -> JsValue {
    let o = Object::new();
    let put = |k: &str, v: JsValue| set(&o, k, &v);
    match r {
        Request::SetOverride { node, control, value } => {
            put("what", "override".into());
            put("node", node.as_str().into());
            put("control", control.as_str().into());
            put("value", to_js(value));
        }
        Request::ClearOverride { node, control } => {
            put("what", "clear".into());
            put("node", node.as_str().into());
            put("control", control.as_str().into());
        }
        Request::Commit(ids) => {
            put("what", "commit".into());
            put("node", node.into());
            put("controls", ids.iter().map(|s| JsValue::from_str(s)).collect::<Array>().into());
        }
        Request::WriteData { node, data } => {
            put("what", "data".into());
            put("node", node.as_str().into());
            put("data", bridge::map_to_object(data).into());
        }
    }
    o.into()
}

#[wasm_bindgen]
impl NodeRunner {
    #[wasm_bindgen(constructor)]
    pub fn new(zone: Option<String>, locale: Option<String>, host: PageHost) -> NodeRunner {
        log_panics();
        NodeRunner {
            nodes: HashMap::new(),
            registry: nodes::registry(),
            shared: SharedState::new(),
            net: PageNet::new(&host),
            clock: page_clock(zone.as_deref(), locale),
        }
    }

    /// Run a node once. `call`: a [`crate::Core::resume`] call (`node`, `type`, `inputs`,
    /// `controls`, `overrides`, `deltaTime`, `totalTime`, `frameCount`, `wired`), with `presses`
    /// (its buttons), `flow` (the id of the flow it's in) and `errors` (what Catch Errors reads).
    /// Returns `{ outputs, requests, waiting }`; throws the node's own message. `waiting`: it asked
    /// for something its TypeScript executor awaits in the same frame, and has no answer yet.
    pub fn run(&mut self, call: &JsValue) -> Result<JsValue, JsError> {
        let (id, ty) = (text(call, "node"), text(call, "type"));
        let at = (ty.clone(), id.clone());
        if !self.nodes.contains_key(&at) {
            let node = self.registry.create(&ty).ok_or_else(|| error(format!("{ty} isn't one of the core's nodes")))?;
            self.nodes.insert(at.clone(), Held { node, edges: EdgeState::default(), values: Vec::new() });
        }
        let held = self.nodes.get_mut(&at).ok_or_else(|| error("just inserted"))?;
        let inputs = map_from_js(&get(call, "inputs"));
        let controls = map_from_js(&get(call, "controls"));
        let overrides: Option<Map> = Some(map_from_js(&get(call, "overrides"))).filter(|m| !m.is_empty());
        // The 3D objects the page gave.
        self.net.three().back(self.shared.get::<Three>());
        for p in strings(&get(call, "presses")) {
            held.edges.press(&p);
        }
        let wired = strings(&get(call, "wired"));
        let flow = get(call, "flow").as_string();
        let errors = error_events(&get(call, "errors"));
        let env = Env {
            delta_time: num(call, "deltaTime"),
            total_time: num(call, "totalTime"),
            frame_count: num(call, "frameCount"),
            random: &mut PageRandom,
            clock: &mut self.clock,
            errors: &errors,
            shared: &mut self.shared,
            net: &mut self.net,
        };
        let mut ctx = Ctx::running(&id, &inputs, &controls, overrides.as_ref(), &mut held.edges, env)
            .at(flow.as_deref().map(|f| (f, id.as_str())))
            .wired(&wired);
        let got = held.node.run(&mut ctx);
        let requests: Array = ctx.take_requests().iter().map(|r| request_to_js(r, &id)).collect();
        let fault = self.net.fault();
        held.values = inputs.into_iter().chain(controls).map(|(_, v)| v).collect();
        let outputs = got.map_err(|e| JsError::new(&e.0))?;
        if let Some(e) = fault {
            return Err(JsError::new(&e));
        }
        self.net.three().show(self.shared.get::<Three>());
        let o = Object::new();
        set(&o, "outputs", &map_to_js(&outputs));
        set(&o, "requests", &requests);
        set(&o, "waiting", &self.net.waiting().into());
        held.values.extend(outputs.into_iter().map(|(_, v)| v));
        Ok(o.into())
    }

    /// What the nodes' promises finish once the page has answers for them (`Node::after_frame`).
    pub fn settle(&mut self) {
        for h in self.nodes.values_mut() {
            h.node.after_frame(&mut self.net);
        }
        self.shared.after_frame(&mut self.net);
        // No node's run to fail with it.
        self.net.fault();
    }

    /// Something came for the nodes between frames ([`crate::Core::between_frames`]).
    #[wasm_bindgen(js_name = betweenFrames)]
    pub fn between_frames(&mut self, now: f64) {
        self.net.between_frames(now);
        self.shared.between_frames(&mut self.net, now);
        for h in self.nodes.values_mut() {
            h.node.between_frames(&mut self.net, now);
        }
    }

    /// A frame begins `now` ms into the run, before any node: the page's objects nothing holds any
    /// more are let go, and what is due by then fires.
    #[wasm_bindgen(js_name = frameStart)]
    pub fn frame_start(&mut self, now: f64) {
        bridge::end_frame(self.nodes.values().flat_map(|h| h.values.iter()));
        self.net.frame(now);
        self.shared.frame_start(&mut self.net, now);
    }

    /// The engine's frame hooks: every node's shared state told the frame begins.
    #[wasm_bindgen(js_name = beginFrame)]
    pub fn begin_frame(&mut self) {
        self.shared.begin_frame();
    }

    /// The engine's frame hooks: and that it is over.
    #[wasm_bindgen(js_name = endFrame)]
    pub fn end_frame(&mut self) {
        self.shared.end_frame();
        if let Some(page) = self.net.scene_host() {
            page.settle(self.shared.get::<Three>());
        }
    }

    /// Stop, `now` ms into the run: every node's state disposed and forgotten, what they share too.
    /// `flow` and `node`, if given, name a node still in a flow: what is kept for it beyond Stop
    /// stays.
    pub fn stop(&mut self, now: f64, flow: Option<String>, node: Option<String>) {
        self.shared.between_frames(&mut self.net, now);
        for h in self.nodes.values_mut() {
            h.node.dispose(&mut self.net);
        }
        self.nodes.clear();
        self.shared.dispose_all(&mut self.net);
        self.shared.gc(&|_| false, &mut self.net);
        let kept = flow.zip(node);
        self.shared.gc_places(&|f, n| kept.as_ref().is_some_and(|(kf, kn)| kf == f && kn == n), &mut self.net);
        self.shared.on_start();
        self.net.three().stop(self.shared.get::<Three>());
        bridge::reset();
    }
}
