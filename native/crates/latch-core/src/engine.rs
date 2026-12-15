//! Runs a flow frame by frame. Mirrors `engine/ExecutionEngine.ts` (`start`, `stop`,
//! `executeFrame`, `executeNode`, `updateGraph`).
//!
//! Two kinds of state, kept apart:
//! - the `Graph` (graph.rs): the flow as it runs (nodes after subflow expansion, run order, wires,
//!   instances), each node with what it carries from frame to frame (`NodeState`). Rebuilt on
//!   every edit, the old graph's node states carried over whole by id;
//! - everything engine-wide, never rebuilt: the clocks and frame count, the random source, the
//!   error events, the shared state, the overrides, dormant node states and stale outputs.
//!
//! Special outputs (`_controlUpdates`, `_preset_code`, `_dynamic*`) write the node's data as
//! `handleSpecialOutputs` does, seen from the node's next run ([`DataUpdate`]). Deferred async
//! nodes aren't native yet.

use crate::errors::ErrorEvents;
use crate::flow::{Flow, LoadError};
use crate::graph::{Graph, NodeState, Slot, is_blank_number};
#[cfg(test)]
use crate::graph::{assemble_controls, coerce_to_port_type};
use crate::net::{Net, NoNet};
use crate::registry::Executors;
use crate::shared::SharedState;
use crate::{Clock, Ctx, Env, Node, Outputs, OwnRequest, RandomSource, Rng, SystemClock};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub use crate::graph::ON_A_LOOP;

/// Largest delta (seconds) one frame may report (`MAX_FRAME_DELTA`): a stall doesn't jump time-
/// based nodes forward by seconds.
pub const MAX_FRAME_DELTA: f64 = 0.25;

pub struct Engine {
    graph: Graph,
    /// Makes each node's executor; shared, so an edit or a Stop can make fresh ones.
    make: Arc<dyn Executors>,
    start_ms: f64,
    last_frame_ms: f64,
    frame_count: f64,
    /// Every node's `Math.random()`, drawn in run order.
    random: Box<dyn RandomSource>,
    /// Every node's `Date.now()` and `performance.now()`.
    clock: Box<dyn Clock>,
    /// `errorEvents.ts`.
    events: ErrorEvents,
    /// What nodes share (the message bus), with `defineLifecycle`'s hooks.
    shared: SharedState,
    /// The host's connections.
    net: Box<dyn Net>,
    /// Runtime overrides by node id (`engine/overrides.ts`: scene morphs, MIDI CC, recorded
    /// motion), laid over a node's controls each run and ranked above a wired input by the
    /// context's readers. Held by id, as the TypeScript's module map is: an id not in the graph
    /// keeps its overrides for when it is; Stop keeps them; an edit that removes ids drops theirs.
    overrides: HashMap<String, Map>,
    /// The state of a node whose type changed, by (id, type): `defineNodeState` stores are per
    /// type and keyed by id, so changing a node back finds its old state. Dropped when the id goes
    /// and on Stop.
    dormant: HashMap<(String, String), Box<dyn Node>>,
    /// Outputs of nodes since removed: `nodeOutputs` keeps them until Stop or Play, and a node
    /// added back under the same id shows them until it runs.
    stale: HashMap<String, Outputs>,
    /// What this frame's special outputs write to node data, applied when the frame ends.
    pending_data: Vec<(usize, Map)>,
    /// The frame's `commitControls` (a node's own overrides kept): applied with the data writes.
    pending_commits: Vec<(usize, Vec<String>)>,
    /// Those writes, for the host to keep in its flow (see [`Engine::take_data_updates`]).
    data_updates: Vec<DataUpdate>,
}

/// A write to a node's saved data from its special outputs (`handleSpecialOutputs`): what the
/// browser writes into the flow. A host that edits the flow keeps it there, or the next
/// [`Engine::update_graph`] would put the old data back.
#[derive(Debug, Clone, PartialEq)]
pub struct DataUpdate {
    /// The subflow the node is in (every copy of it takes the write), or `None` for the flow's own.
    pub flow: Option<String>,
    pub node: String,
    pub data: Map,
}

/// `handleSpecialOutputs`: what a node's outputs write to its data, if anything. A Shader's preset
/// code goes into `code`; `_controlUpdates` (an object) writes its own keys, last.
fn special_updates(out: &Outputs) -> Option<Map> {
    let mut data = Map::new();
    let mut any = false;
    for (port, key) in [
        ("_dynamicInputs", "_dynamicInputs"),
        ("_dynamicControls", "_dynamicControls"),
        ("_dynamicOutputs", "_dynamicOutputs"),
        ("_preset_code", "code"),
    ] {
        if let Some(v) = out.get(port) {
            data.insert(key.into(), v.clone());
            any = true;
        }
    }
    // `controlUpdates && typeof controlUpdates === 'object'`, then `Object.assign`: an array's
    // indices are its keys.
    match out.get("_controlUpdates") {
        Some(Value::Object(o)) => {
            data.extend(o.iter().map(|(k, v)| (k.clone(), v.clone())));
            any = true;
        }
        Some(Value::Array(a)) => {
            data.extend(a.iter().enumerate().map(|(k, v)| (k.to_string(), v.clone())));
            any = true;
        }
        _ => {}
    }
    any.then_some(data)
}

/// The control holding a code node's source (`codeKeyOf`, services/security/flowTrust.ts).
fn code_key_of(ty: &str) -> Option<&'static str> {
    match ty {
        "function" | "audio-code" => Some("code"),
        "expression" => Some("expression"),
        "agent" => Some("goal"),
        _ => None,
    }
}

const CODE_DISABLED_KEY: &str = "_codeDisabled";

impl Engine {
    /// Build the engine for a flow that runs no subflows (see [`Engine::with_subflows`]).
    pub fn new(flow: &Flow, make: impl Executors + 'static) -> Result<Engine, LoadError> {
        Engine::with_subflows(flow, &[], make)
    }

    /// Build the engine for a flow, its Subflow and Replicator nodes running `subflows` (only those
    /// marked as subflows). Fails for a node saved at an older data version than its definition's
    /// whose type has no migration in `make`, and for two nodes with one id once subflows expand.
    pub fn with_subflows(flow: &Flow, subflows: &[Flow], make: impl Executors + 'static) -> Result<Engine, LoadError> {
        let make: Arc<dyn Executors> = Arc::new(make);
        let graph = Graph::build(flow, subflows, &*make)?;
        let mut engine = Engine {
            graph,
            make,
            start_ms: 0.0,
            last_frame_ms: 0.0,
            frame_count: 0.0,
            random: Box::new(Rng::new(0)),
            clock: Box::new(SystemClock::default()),
            events: ErrorEvents::new(),
            shared: SharedState::new(),
            net: Box::new(NoNet),
            overrides: HashMap::new(),
            dormant: HashMap::new(),
            stale: HashMap::new(),
            pending_data: Vec::new(),
            pending_commits: Vec::new(),
            data_updates: Vec::new(),
        };
        engine.report_loops();
        Ok(engine)
    }

    /// A node on a wiring loop, or after one, never runs: its error event says so.
    fn report_loops(&mut self) {
        for i in 0..self.graph.slots.len() {
            if !self.graph.slots[i].runs {
                self.report_error(i, Some(ON_A_LOOP));
            }
        }
    }

    /// `reportNodeError` with `errorInfo(node)`: the label, or the type when the label is empty.
    fn report_error(&mut self, i: usize, message: Option<&str>) {
        let Slot { id, ty, label, .. } = &self.graph.slots[i];
        self.events.report(id, message, label, ty);
    }

    /// Every node's errors appearing, changing and clearing (what Catch Errors reads).
    pub fn error_events(&self) -> &ErrorEvents {
        &self.events
    }

    /// Where nodes' random numbers come from: `Rng::new(seed)` for a repeatable run, or recorded
    /// draws when replaying a browser run. A new engine draws from `Rng::new(0)`.
    pub fn set_random(&mut self, source: Box<dyn RandomSource>) {
        self.random = source;
    }

    /// Where nodes' clock readings come from: [`SystemClock`] unless set.
    pub fn set_clock(&mut self, clock: Box<dyn Clock>) {
        self.clock = clock;
    }

    /// The connections nodes find (`ctx.connection()`): none unless set.
    pub fn set_net(&mut self, net: Box<dyn Net>) {
        self.net = net;
    }

    /// The host's side of [`Engine::set_net`]'s net, as nodes see it (a texture's pixels).
    pub fn net(&mut self) -> &mut dyn Net {
        self.net.as_mut()
    }

    /// `start()`: time counts from `now_ms`, the frame count restarts and old outputs go.
    pub fn start(&mut self, now_ms: f64) {
        self.start_ms = now_ms;
        self.last_frame_ms = 0.0;
        self.frame_count = 0.0;
        self.graph.slots.iter_mut().for_each(|s| s.state.outputs = None);
        self.graph.instances.iter_mut().for_each(|s| s.outputs = None);
        self.stale.clear();
        self.shared.on_start();
    }

    /// `updateGraph`: the flow was edited while it runs (a node or wire added or removed, a control
    /// changed). The graph is rebuilt, and each node whose id is still there takes its old
    /// `NodeState` whole (its executor's state, trigger edges, outputs and error badge), with two
    /// exceptions:
    /// - a node whose type changed gets the state it had when it last had the new type (`dormant`),
    ///   else a fresh one; its old state waits, as `defineNodeState` stores are per type and keyed
    ///   by id;
    /// - a node now on a loop shows the loop's error.
    ///
    /// Control values that didn't change keep their references, as the editor keeps an untouched
    /// node's data (a Constant's list stays `===` itself). Outputs of a node or instance that goes
    /// wait in `stale` for an id that comes back, whichever way it turns between a node and an
    /// instance. Engine-wide state carries on: the error events drop removed nodes' current errors
    /// (`gc`, no event); the shared state's and overrides' gc runs, and removed ids' dormant states
    /// go, only when an id went (as `updateGraph` runs the lifecycles').
    ///
    /// On an error (a node saved at an older version, an id taken twice) nothing changes.
    pub fn update_graph(&mut self, flow: &Flow, subflows: &[Flow]) -> Result<(), LoadError> {
        let mut next = Graph::build(flow, subflows, &*self.make)?;
        let mut old = std::mem::take(&mut self.graph);
        // What leaves first, so an id that turns between a node and an instance finds its outputs.
        for inst in &mut old.instances {
            if next.instance(&inst.id).is_none()
                && let Some(out) = inst.outputs.take()
            {
                self.stale.insert(inst.id.clone(), out);
            }
        }
        for s in &mut old.slots {
            if next.slot(&s.id).is_none()
                && let Some(out) = s.state.outputs.take()
            {
                self.stale.insert(s.id.clone(), out);
            }
        }
        for s in &mut next.slots {
            let Some(j) = old.slot(&s.id) else {
                s.state.outputs = self.stale.remove(&s.id);
                continue;
            };
            let was = &mut old.slots[j];
            let mut carried = std::mem::take(&mut was.state);
            if was.ty != s.ty {
                if let Some(n) = carried.node.take() {
                    self.dormant.insert((was.id.clone(), was.ty.clone()), n);
                }
                carried.node = self.dormant.remove(&(s.id.clone(), s.ty.clone())).or_else(|| s.state.node.take());
            }
            if !s.runs {
                carried.error = s.state.error.take();
            }
            for (key, value) in s.controls.iter_mut() {
                if let Some(v) = was.controls.get(key)
                    && v == value
                {
                    *value = v.clone();
                }
            }
            s.state = carried;
        }
        for s in &mut old.slots {
            if let Some(n) = s.state.node.as_mut() {
                n.dispose(self.net.as_mut());
            }
        }
        for inst in &mut next.instances {
            match old.instances.iter_mut().find(|o| o.id == inst.id) {
                Some(o) => {
                    inst.outputs = o.outputs.take();
                    inst.error = o.error.take();
                }
                None => inst.outputs = self.stale.remove(&inst.id),
            }
        }
        let valid: HashSet<&str> =
            next.slots.iter().map(|s| s.id.as_str()).chain(next.instances.iter().map(|s| s.id.as_str())).collect();
        self.events.gc(|id| valid.contains(id));
        if old.index.keys().any(|id| !valid.contains(id.as_str())) {
            self.shared.gc(&|id| valid.contains(id), self.net.as_mut());
            self.overrides.retain(|id, _| valid.contains(id.as_str()));
            self.dormant.retain(|(id, _), n| {
                let keep = valid.contains(id.as_str());
                if !keep {
                    n.dispose(self.net.as_mut());
                }
                keep
            });
        }
        drop(valid);
        self.graph = next;
        self.report_loops();
        Ok(())
    }

    /// `stop()`: every node's state is disposed (fresh executors for the next run). Error badges
    /// stay: the runtime store's `stop()` keeps its node metrics, so a badge lasts until the node
    /// next runs (and a node on a loop, which never runs, keeps its badge).
    pub fn stop(&mut self) {
        for s in &mut self.graph.slots {
            if let Some(n) = s.state.node.as_mut() {
                n.dispose(self.net.as_mut());
            }
            s.state = NodeState { node: self.make.create(&s.ty), error: s.state.error.take(), ..NodeState::default() };
        }
        self.graph.instances.iter_mut().for_each(|s| s.outputs = None);
        self.stale.clear();
        self.frame_count = 0.0;
        self.events.dispose_all();
        self.shared.dispose_all(self.net.as_mut());
        self.dormant.values_mut().for_each(|n| n.dispose(self.net.as_mut()));
        self.dormant.clear();
    }

    /// A live host waiting for the next frame (or, after Stop, for [`Engine::busy`] work to end),
    /// at clock reading `now_ms`: shared state handles what arrived (see
    /// [`crate::shared::Shared::between_frames`]).
    pub fn between_frames(&mut self, now_ms: f64) {
        self.net.between_frames(now_ms - self.start_ms);
        self.shared.between_frames(self.net.as_mut(), now_ms - self.start_ms);
    }

    /// Work Stop set going is still running (a CONDUYT board's cleanup draining, a Bluetooth
    /// chain a node left).
    pub fn busy(&self) -> bool {
        self.shared.busy() || self.net.busy()
    }

    /// One frame at clock reading `now_ms` (`executeFrame`): delta from the last frame, clamped;
    /// every node in run order.
    pub fn frame(&mut self, now_ms: f64) {
        let raw = if self.last_frame_ms > 0.0 { (now_ms - self.last_frame_ms) / 1000.0 } else { 1.0 / 60.0 };
        let delta = if raw > MAX_FRAME_DELTA { MAX_FRAME_DELTA } else { raw };
        self.last_frame_ms = now_ms;
        self.frame_count += 1.0;
        self.clock.frame(now_ms);
        self.net.frame(now_ms);
        let total = (now_ms - self.start_ms) / 1000.0;
        self.shared.begin_frame();
        for k in 0..self.graph.order.len() {
            self.run_node(self.graph.order[k], delta, total);
        }
        self.shared.end_frame();
        self.fold_subflow_instances();
        self.apply_data_updates();
    }

    /// The frame's writes to node data (`updateNodeData`, then the watcher rebuilding the graph
    /// before the next frame): a node of the flow takes its own; a node copied from a subflow
    /// writes that subflow, so every copy of it takes the write. Seen from each node's next run.
    fn apply_data_updates(&mut self) {
        // `commit(nodeId, id)` (stores/bindings.ts): an override still held is dropped and
        // written into the node's data; one already gone writes nothing.
        for (i, keys) in std::mem::take(&mut self.pending_commits) {
            let id = self.graph.slots[i].id.clone();
            let mut data = Map::new();
            for k in keys {
                if let Some(v) = self.overrides.get(&id).and_then(|o| o.get(&k)).cloned() {
                    self.clear_override(&id, Some(&k));
                    data.insert(k, v);
                }
            }
            if !data.is_empty() {
                self.pending_data.push((i, data));
            }
        }
        for (i, data) in std::mem::take(&mut self.pending_data) {
            let (ty, origin) = (self.graph.slots[i].ty.clone(), self.graph.slots[i].origin.clone());
            let id = self.graph.slots[i].id.clone();
            // `applyNodeData`: a write may disable code but not enable it, and never changes the
            // node's type.
            let mut data = data;
            if data.get(CODE_DISABLED_KEY).is_some_and(|v| *v != Value::Bool(true)) {
                data.shift_remove(CODE_DISABLED_KEY);
            }
            if data.get("nodeType").is_some_and(|v| *v != Value::Str(ty.clone())) {
                data.shift_remove("nodeType");
            }
            let targets: Vec<usize> = match &origin {
                Some(o) => {
                    (0..self.graph.slots.len()).filter(|&j| self.graph.slots[j].origin.as_ref() == Some(o)).collect()
                }
                None => vec![i],
            };
            for j in targets {
                let s = &mut self.graph.slots[j];
                // Editing a code node's source clears its disabled flag.
                let edits_code = code_key_of(&s.ty).is_some_and(|k| {
                    !data.contains_key(CODE_DISABLED_KEY) && data.get(k).is_some_and(|v| s.saved.get(k) != Some(v))
                });
                for (k, v) in &data {
                    match k.as_str() {
                        // Not controls (`executeNode` leaves them out); the label names the node's errors.
                        "nodeType" | "definition" => {}
                        "label" => s.label = if let Value::Str(l) = v { l.clone() } else { String::new() },
                        _ => {
                            s.saved.insert(k.clone(), v.clone());
                        }
                    }
                }
                if edits_code && s.saved.contains_key(CODE_DISABLED_KEY) {
                    s.saved.shift_remove(CODE_DISABLED_KEY);
                }
                s.controls = crate::graph::assemble_controls(s.def, &s.saved);
            }
            let (flow, node) = match origin {
                Some((f, n)) => (Some(f), n),
                None => (None, id),
            };
            self.data_updates.push(DataUpdate { flow, node, data });
        }
    }

    /// The writes to node data since last asked (see [`DataUpdate`]).
    pub fn take_data_updates(&mut self) -> Vec<DataUpdate> {
        std::mem::take(&mut self.data_updates)
    }

    /// `foldSubflowInstances`: each visible instance shows its output ports' values (the `value`
    /// of the Subflow Output behind each, unset ones left out) and the first error inside it; a
    /// Replicator, which shows its own outputs, takes only the first error inside its copies.
    fn fold_subflow_instances(&mut self) {
        let mut instances = std::mem::take(&mut self.graph.instances);
        for s in &mut instances {
            let mut out = Outputs::new();
            for (port, n) in &s.ports {
                if let Some(v) = self.graph.slots[*n].state.outputs.as_ref().and_then(|o| o.get("value"))
                    && *v != Value::Undefined
                {
                    out.insert(port.clone(), v.clone());
                }
            }
            s.outputs = Some(out);
            s.error = self.graph.first_inner_error(&s.members);
        }
        self.graph.instances = instances;
        for k in 0..self.graph.replicators.len() {
            let (slot, ref members) = self.graph.replicators[k];
            let error = self.graph.first_inner_error(members);
            self.graph.slots[slot].state.error = error;
        }
    }

    fn run_node(&mut self, i: usize, delta: f64, total: f64) {
        if self.graph.slots[i].state.node.is_none() {
            return; // no executor: no outputs, as for a type the engine has none for
        }
        let inputs = self.graph.read_inputs(i);
        let frame_count = self.frame_count;
        let Slot { state, controls, id, def, .. } = &mut self.graph.slots[i];
        let overrides = self.overrides.get(id.as_str());
        // Overrides on top, but not a blank number, and an unset one does set (unlike a saved
        // value); the readers get them all.
        let overlaid;
        let controls = match overrides {
            Some(o) => {
                let mut c = controls.clone();
                for (key, value) in o {
                    if !is_blank_number(*def, key, value) {
                        c.insert(key.clone(), value.clone());
                    }
                }
                overlaid = c;
                &overlaid
            }
            None => &*controls,
        };
        let NodeState { node, edges, .. } = state;
        let env = Env {
            delta_time: delta,
            total_time: total,
            frame_count,
            random: self.random.as_mut(),
            clock: self.clock.as_mut(),
            errors: &self.events,
            shared: &mut self.shared,
            net: self.net.as_mut(),
        };
        let mut ctx = Ctx::running(id, &inputs, controls, overrides, edges, env);
        let result = node.as_mut().expect("checked above").run(&mut ctx);
        let own = ctx.take_own_requests();
        let error = match result {
            Ok(out) => {
                if let Some(data) = special_updates(&out) {
                    self.pending_data.push((i, data));
                }
                // A soft error: a non-empty string `error` output, else a non-empty `_error`.
                let soft = match (out.get("error"), out.get("_error")) {
                    (Some(Value::Str(e)), _) if !e.is_empty() => Some(e.clone()),
                    (_, Some(Value::Str(e))) if !e.is_empty() => Some(e.clone()),
                    _ => None,
                };
                state.outputs = Some(out);
                soft
            }
            // `err.message || 'error'` for the event; the node's last error keeps the message.
            Err(e) => Some(e.0),
        };
        let event = error.as_deref().map(|e| if e.is_empty() { "error" } else { e });
        let event = event.map(str::to_owned);
        self.graph.slots[i].state.error = error;
        self.report_error(i, event.as_deref());
        // The node's own overrides change as it returns; its commits wait for the frame's end.
        if !own.is_empty() {
            let id = self.graph.slots[i].id.clone();
            for r in own {
                match r {
                    OwnRequest::Set(k, v) => self.set_override(&id, &k, v),
                    OwnRequest::Clear(k) => self.clear_override(&id, Some(&k)),
                    OwnRequest::Commit(keys) => self.pending_commits.push((i, keys)),
                }
            }
        }
    }

    /// `setOverride`: held by id whether or not a node by that id runs now; it applies when one
    /// does (a binding that kept firing while its node was deleted, then brought back by undo).
    pub fn set_override(&mut self, node: &str, control: &str, value: Value) {
        self.overrides.entry(node.to_owned()).or_default().insert(control.to_owned(), value);
    }

    /// `clearOverride`: one of a node's overrides, or all of them.
    pub fn clear_override(&mut self, node: &str, control: Option<&str>) {
        match control {
            Some(c) => {
                if let Some(o) = self.overrides.get_mut(node) {
                    o.shift_remove(c);
                    if o.is_empty() {
                        self.overrides.remove(node);
                    }
                }
            }
            None => {
                self.overrides.remove(node);
            }
        }
    }

    /// `clearAllOverrides`.
    pub fn clear_all_overrides(&mut self) {
        self.overrides.clear();
    }

    /// A node's last outputs (`getNodeOutputs`); for a visible subflow instance, what it shows.
    pub fn outputs(&self, id: &str) -> Option<&Outputs> {
        match self.graph.slot(id) {
            Some(i) => self.graph.slots[i].state.outputs.as_ref(),
            None => self.graph.instance(id).and_then(|s| s.outputs.as_ref()),
        }
    }

    /// A node's error badge (the runtime store's `lastError`); for a visible subflow instance, the
    /// first error inside it.
    pub fn last_error(&self, id: &str) -> Option<&str> {
        match self.graph.slot(id) {
            Some(i) => self.graph.slots[i].state.error.as_deref(),
            None => self.graph.instance(id).and_then(|s| s.error.as_deref()),
        }
    }

    /// Node ids in run order.
    pub fn run_order(&self) -> Vec<&str> {
        self.graph.order.iter().map(|&i| self.graph.slots[i].id.as_str()).collect()
    }

    /// Nodes that never run: on a wiring loop, or after one.
    pub fn on_a_loop(&self) -> Vec<&str> {
        self.graph.slots.iter().filter(|s| !s.runs).map(|s| s.id.as_str()).collect()
    }

    /// Node types in the flow with no native executor, in first-use order.
    pub fn missing_executors(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for s in &self.graph.slots {
            if s.state.node.is_none() && !out.contains(&s.ty.as_str()) {
                out.push(&s.ty);
            }
        }
        out
    }

    /// Every node id with its type, in flow order.
    pub fn nodes(&self) -> impl Iterator<Item = (&str, &str)> {
        self.graph.slots.iter().map(|s| (s.id.as_str(), s.ty.as_str()))
    }

    /// What the canvas shows: every node id that runs, then each visible subflow instance (which
    /// never runs itself, but has outputs and a badge through [`Engine::outputs`] and
    /// [`Engine::last_error`]).
    pub fn visible(&self) -> impl Iterator<Item = &str> {
        let g = &self.graph;
        g.slots.iter().map(|s| s.id.as_str()).chain(g.instances.iter().map(|s| s.id.as_str()))
    }

    /// Every wire as (source node, target node), subflows expanded; and each visible subflow
    /// instance as fed by its Subflow Output nodes, since it shows their values.
    pub fn wires(&self) -> impl Iterator<Item = (&str, &str)> {
        let g = &self.graph;
        let wires =
            g.wires_into.iter().enumerate().flat_map(move |(t, ws)| {
                ws.iter().map(move |w| (g.slots[w.source].id.as_str(), g.slots[t].id.as_str()))
            });
        let instances = g
            .instances
            .iter()
            .flat_map(move |s| s.ports.iter().map(move |&(_, n)| (g.slots[n].id.as_str(), s.id.as_str())));
        wires.chain(instances)
    }

    pub fn frame_count(&self) -> f64 {
        self.frame_count
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coercion_matches_coerce_to_port_type() {
        assert_eq!(coerce_to_port_type(&Value::Bool(true), Some("number")), Value::Num(1.0));
        assert_eq!(coerce_to_port_type(&Value::Num(f64::NAN), Some("boolean")), Value::Bool(true));
        assert_eq!(coerce_to_port_type(&Value::Num(0.0), Some("boolean")), Value::Bool(false));
        assert_eq!(coerce_to_port_type(&Value::Num(1e21), Some("string")), Value::from("1e+21"));
        assert_eq!(coerce_to_port_type(&Value::from("3"), Some("number")), Value::from("3"));
        assert_eq!(coerce_to_port_type(&Value::Bool(false), Some("any")), Value::Bool(false));
        assert_eq!(coerce_to_port_type(&Value::Bool(false), Some("string")), Value::from("false"));
    }

    #[test]
    fn blank_numbers_run_on_their_default() {
        let def = latch_defs::get("lfo").unwrap();
        let mut saved = Map::new();
        saved.insert("frequency".into(), Value::from("  "));
        saved.insert("waveform".into(), Value::from(""));
        let c = assemble_controls(Some(def), &saved);
        assert_eq!(c.get("frequency"), Some(&Value::Num(1.0)), "a blank number keeps the default");
        assert_eq!(c.get("waveform"), Some(&Value::from("")), "a blank select is a value");
    }

    /// A test node: its controls and inputs (as `in:<port>`) come back as outputs, with the frame
    /// count and the clock's `Date.now()`; a `throw` control makes it throw that message.
    struct Echo;

    impl Node for Echo {
        fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, crate::NodeError> {
            if let Some(Value::Str(m)) = ctx.controls.get("throw") {
                return Err(crate::NodeError::new(m.clone()));
            }
            let mut out = ctx.controls.clone();
            for (k, v) in ctx.inputs {
                out.insert(format!("in:{k}"), v.clone());
            }
            out.insert("frame".into(), Value::Num(ctx.frame_count));
            out.insert("now".into(), Value::Num(ctx.date_now()));
            Ok(out)
        }
    }

    fn echo(_: &str) -> Option<Box<dyn Node>> {
        Some(Box::new(Echo))
    }

    fn engine(nodes: serde_json::Value, edges: serde_json::Value) -> Result<Engine, LoadError> {
        let doc = serde_json::json!({"format": "latch-flow", "formatVersion": 2,
            "flow": {"id": "f", "name": "f", "nodes": nodes, "edges": edges}});
        Engine::new(&Flow::from_doc(&doc)?, echo)
    }

    fn out<'a>(e: &'a Engine, id: &str, key: &str) -> Option<&'a Value> {
        e.outputs(id).and_then(|o| o.get(key))
    }

    #[test]
    fn wires_into_a_multiple_input_gather_and_a_portless_wire_reads_nothing() {
        use serde_json::json;
        let mut e = engine(
            json!([
                {"id": "a", "type": "constant", "controls": {"value": 1, "": 9}},
                {"id": "b", "type": "constant", "controls": {"value": 2}},
                {"id": "t", "type": "constant", "controls": {"value": true}},
                {"id": "c", "type": "counter", "controls": {}},
                {"id": "d", "type": "string-length", "controls": {}},
            ]),
            json!([
                {"id": "e0", "from": "a:value", "to": "c:increment"},
                {"id": "e1", "from": "b:value", "to": "c:increment"},
                {"id": "e2", "from": "a", "to": "c:set"},
                {"id": "e3", "from": "t:value", "to": "d:input"},
            ]),
        )
        .unwrap();
        e.frame(16.0);
        e.frame(32.0);
        assert_eq!(out(&e, "c", "in:increment"), Some(&Value::array(vec![Value::Num(1.0), Value::Num(2.0)])));
        assert_eq!(out(&e, "c", "in:set"), None, "a wire with no port carries nothing, even from a `\"\"` output");
        assert_eq!(e.run_order(), ["a", "b", "t", "c", "d"]);
        assert_eq!(out(&e, "d", "in:input"), Some(&Value::from("true")), "a boolean into a string port");
        assert_eq!(out(&e, "a", "frame"), Some(&Value::Num(2.0)));
        assert_eq!(e.frame_count(), 2.0);
    }

    #[test]
    fn soft_errors_skip_empty_text() {
        use serde_json::json;
        let mut e = engine(
            json!([
                {"id": "a", "type": "constant", "controls": {"error": ""}},
                {"id": "b", "type": "constant", "controls": {"error": "", "_error": "second"}},
                {"id": "c", "type": "constant", "controls": {"error": "first", "_error": "second"}},
                {"id": "d", "type": "constant", "controls": {"throw": "thrown"}},
                {"id": "u", "type": "constant", "controls": {"_error": ""}},
            ]),
            json!([]),
        )
        .unwrap();
        e.frame(16.0);
        assert_eq!(e.last_error("a"), None);
        assert_eq!(e.last_error("u"), None);
        assert_eq!(e.last_error("b"), Some("second"));
        assert_eq!(e.last_error("c"), Some("first"));
        assert_eq!(e.last_error("d"), Some("thrown"));
        let current: Vec<&str> = e.error_events().current().map(|(id, _)| id).collect();
        assert_eq!(current, ["b", "c", "d"]);
    }

    #[test]
    fn saved_versions_older_fail_and_newer_are_kept() {
        use serde_json::json;
        let def = latch_defs::get("shader").unwrap();
        assert!(def.data_version > 1, "shader is versioned");
        let at = |v: u32| json!([{"id": "s", "type": "shader", "version": v, "controls": {}}]);
        assert!(
            matches!(engine(at(def.data_version - 1), json!([])), Err(LoadError::NeedsMigration { ref node, saved, .. }) if node == "s" && saved == def.data_version - 1),
            "needs a migration"
        );
        let mut same = engine(at(def.data_version), json!([])).unwrap();
        same.frame(16.0);
        assert_eq!(out(&same, "s", "_savedVersion"), None);
        let mut newer = engine(at(def.data_version + 1), json!([])).unwrap();
        newer.frame(16.0);
        assert_eq!(out(&newer, "s", "_savedVersion"), Some(&Value::Num(f64::from(def.data_version + 1))));
    }

    #[test]
    fn an_edit_drops_removed_nodes_errors_and_reports_new_loops() {
        use serde_json::json;
        let flow = |nodes: serde_json::Value, edges: serde_json::Value| {
            Flow::from_doc(&json!({"format": "latch-flow", "formatVersion": 2,
                "flow": {"id": "f", "name": "f", "nodes": nodes, "edges": edges}}))
            .unwrap()
        };
        let mut e = engine(
            json!([{"id": "t", "type": "constant", "controls": {"throw": "x"}}, {"id": "k", "type": "constant", "controls": {}}]),
            json!([]),
        )
        .unwrap();
        e.frame(16.0);
        let current = |e: &Engine| {
            e.error_events().current().map(|(id, e)| (id.to_owned(), e.message.clone())).collect::<Vec<_>>()
        };
        assert_eq!(current(&e), [("t".to_owned(), "x".to_owned())]);
        // t goes (its error with it, no event); k and a new p wire into a loop.
        let before = e.error_events().since(0).count();
        e.update_graph(
            &flow(
                json!([{"id": "k", "type": "add", "controls": {}}, {"id": "p", "type": "add", "controls": {}}]),
                json!([{"id": "e0", "from": "k:result", "to": "p:a"}, {"id": "e1", "from": "p:result", "to": "k:a"}]),
            ),
            &[],
        )
        .unwrap();
        assert_eq!(current(&e), [("k".to_owned(), ON_A_LOOP.to_owned()), ("p".to_owned(), ON_A_LOOP.to_owned())]);
        assert_eq!(e.error_events().since(0).count(), before + 2, "two loop events, none for t");
        // Out of the loop: running nodes report nothing new until they run.
        e.update_graph(&flow(json!([{"id": "k", "type": "add", "controls": {}}]), json!([])), &[]).unwrap();
        assert_eq!(current(&e), [("k".to_owned(), ON_A_LOOP.to_owned())], "its badge stays until it runs");
        e.frame(32.0);
        assert_eq!(current(&e), []);
    }

    #[test]
    fn shared_state_gets_each_lifecycle_hook_where_the_engine_runs_them() {
        use crate::shared::Shared;
        use serde_json::json;
        #[derive(Default)]
        struct Log(Vec<String>);
        impl Shared for Log {
            fn begin_frame(&mut self) {
                self.0.push("begin".into());
            }
            fn end_frame(&mut self) {
                self.0.push("end".into());
            }
            fn on_start(&mut self) {
                self.0.push("start".into());
            }
            fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn crate::net::Net) {
                self.0.retain(|s| s.strip_prefix("run:").is_none_or(valid));
                self.0.push("gc".into());
            }
            fn dispose_all(&mut self, _net: &mut dyn crate::net::Net) {
                self.0 = vec!["disposed".into()];
            }
        }
        struct Logs;
        impl Node for Logs {
            fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, crate::NodeError> {
                let id = ctx.node_id;
                ctx.shared::<Log>().0.push(format!("run:{id}"));
                Ok(Outputs::new())
            }
        }
        let make = |_: &str| Some(Box::new(Logs) as Box<dyn Node>);
        let flow = |ids: &[&str]| {
            let nodes: Vec<_> = ids.iter().map(|id| json!({"id": id, "type": "constant", "controls": {}})).collect();
            Flow::from_doc(&json!({"format": "latch-flow", "formatVersion": 2,
                "flow": {"id": "f", "name": "f", "nodes": nodes, "edges": []}}))
            .unwrap()
        };
        let mut e = Engine::new(&flow(&["a", "b"]), make).unwrap();
        e.start(0.0);
        e.frame(16.0);
        assert_eq!(e.shared.get::<Log>().0, ["run:a", "run:b", "end"], "made by a; the hooks before missed it");
        e.shared.get::<Log>().0.clear();
        e.start(0.0);
        e.frame(16.0);
        assert_eq!(e.shared.get::<Log>().0, ["start", "begin", "run:a", "run:b", "end"]);
        // An edit that removes nothing runs no gc; the state carries on.
        e.update_graph(&flow(&["a", "b", "c"]), &[]).unwrap();
        assert_eq!(e.shared.get::<Log>().0.len(), 5);
        // One that removes b does, over the ids left.
        e.update_graph(&flow(&["a", "c"]), &[]).unwrap();
        assert_eq!(e.shared.get::<Log>().0, ["start", "begin", "run:a", "end", "gc"]);
        e.stop();
        assert_eq!(e.shared.get::<Log>().0, ["disposed"]);
    }

    #[test]
    fn an_expanded_id_taken_by_another_node_is_refused() {
        use serde_json::json;
        let doc = json!({"format": "latch-flow", "formatVersion": 2, "activeFlowId": "main", "exportedFlows": [
            {"format": "latch-flow", "formatVersion": 2, "flow": {"id": "main", "name": "m", "nodes": [
                {"id": "i1", "type": "subflow", "controls": {"subflowId": "s"}},
                {"id": "i1/k", "type": "constant", "controls": {}}], "edges": []}},
            {"format": "latch-flow", "formatVersion": 2, "flow": {"id": "s", "name": "s", "kind": "subflow",
                "nodes": [{"id": "k", "type": "constant", "controls": {}}], "edges": []}}]});
        let (flow, subflows) = Flow::from_file(&doc).unwrap();
        let err = Engine::with_subflows(&flow, &subflows, echo).err().expect("refused");
        assert!(err.to_string().contains("i1/k"), "{err}");
    }

    #[test]
    fn special_outputs_write_the_node_from_its_next_run() {
        use serde_json::json;
        let mut e = engine(
            json!([{"id": "a", "type": "constant", "controls": {
                "x": 1,
                "_preset_code": "void main() {}",
                "_controlUpdates": {"x": 5, "code": "edited", "nodeType": "other", "_codeDisabled": false, "label": "Named"},
            }}]),
            json!([]),
        )
        .unwrap();
        e.frame(16.0);
        assert_eq!(out(&e, "a", "x"), Some(&Value::Num(1.0)), "not in the frame that wrote it");
        e.frame(32.0);
        assert_eq!(out(&e, "a", "x"), Some(&Value::Num(5.0)));
        assert_eq!(out(&e, "a", "code"), Some(&Value::from("edited")), "_controlUpdates writes after _preset_code");
        assert_eq!(out(&e, "a", "nodeType"), None, "a write never changes the type");
        assert_eq!(out(&e, "a", "_codeDisabled"), None, "nor enables code");
        assert_eq!(out(&e, "a", "label"), None, "the label isn't a control");
        let updates = e.take_data_updates();
        assert_eq!(updates.len(), 2);
        assert_eq!((updates[0].flow.as_deref(), updates[0].node.as_str()), (None, "a"));
        let keys: Vec<&str> = updates[0].data.keys().map(String::as_str).collect();
        assert_eq!(keys, ["code", "x", "label"]);
        assert!(e.take_data_updates().is_empty());
    }

    #[test]
    fn a_node_sets_clears_and_commits_its_own_overrides() {
        use serde_json::json;
        /// Frame 1: overrides `x` and `y`. Frame 2: clears `y`, commits `x` and `z` (never set).
        struct Own(u32);
        impl Node for Own {
            fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, crate::NodeError> {
                self.0 += 1;
                let mut out = Outputs::new();
                for k in ["x", "y"] {
                    out.insert(k.into(), ctx.controls.get(k).cloned().unwrap_or(Value::Undefined));
                }
                if self.0 == 1 {
                    ctx.set_override("x", Value::Num(5.0));
                    ctx.set_override("y", Value::Num(6.0));
                    assert_eq!(ctx.controls.get("x"), Some(&Value::Num(1.0)), "not seen in the same run");
                } else if self.0 == 2 {
                    ctx.clear_override("y");
                    ctx.commit_controls(&["x".to_owned(), "z".to_owned()]);
                }
                Ok(out)
            }
        }
        let doc = json!({"format": "latch-flow", "formatVersion": 2, "flow": {"id": "main", "name": "m",
            "nodes": [{"id": "a", "type": "own", "controls": {"x": 1, "y": 2}}], "edges": []}});
        let (flow, subflows) = Flow::from_file(&doc).unwrap();
        let make = |ty: &str| -> Option<Box<dyn Node>> { (ty == "own").then(|| Box::new(Own(0)) as Box<dyn Node>) };
        let mut e = Engine::with_subflows(&flow, &subflows, make).unwrap();
        e.frame(16.0);
        assert_eq!((out(&e, "a", "x"), out(&e, "a", "y")), (Some(&Value::Num(1.0)), Some(&Value::Num(2.0))));
        assert!(e.take_data_updates().is_empty(), "an override alone writes nothing");
        e.frame(32.0);
        assert_eq!((out(&e, "a", "x"), out(&e, "a", "y")), (Some(&Value::Num(5.0)), Some(&Value::Num(6.0))));
        let updates = e.take_data_updates();
        assert_eq!(updates.len(), 1);
        let keys: Vec<&str> = updates[0].data.keys().map(String::as_str).collect();
        assert_eq!(keys, ["x"], "z held no override, so nothing of it is written");
        assert!(e.overrides.is_empty(), "the commit dropped x; y was cleared");
        e.frame(48.0);
        assert_eq!((out(&e, "a", "x"), out(&e, "a", "y")), (Some(&Value::Num(5.0)), Some(&Value::Num(2.0))));
    }

    #[test]
    fn a_write_from_a_subflow_copy_reaches_every_copy_next_frame() {
        use serde_json::json;
        /// Writes its own id to `seen`, and shows what `seen` was.
        struct Writer;
        impl Node for Writer {
            fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, crate::NodeError> {
                let mut out = Outputs::new();
                out.insert("seen".into(), ctx.controls.get("seen").cloned().unwrap_or(Value::Undefined));
                let mut w = Map::new();
                w.insert("seen".into(), Value::from(ctx.node_id));
                out.insert("_controlUpdates".into(), Value::Object(w.into()));
                Ok(out)
            }
        }
        let doc = json!({"format": "latch-flow", "formatVersion": 2, "activeFlowId": "main", "exportedFlows": [
            {"format": "latch-flow", "formatVersion": 2, "flow": {"id": "main", "name": "m", "nodes": [
                {"id": "i1", "type": "subflow", "controls": {"subflowId": "s"}},
                {"id": "i2", "type": "subflow", "controls": {"subflowId": "s"}}], "edges": []}},
            {"format": "latch-flow", "formatVersion": 2, "flow": {"id": "s", "name": "s", "kind": "subflow",
                "nodes": [{"id": "k", "type": "writer", "controls": {}}], "edges": []}}]});
        let (flow, subflows) = Flow::from_file(&doc).unwrap();
        let make = |ty: &str| -> Option<Box<dyn Node>> { (ty == "writer").then(|| Box::new(Writer) as Box<dyn Node>) };
        let mut e = Engine::with_subflows(&flow, &subflows, make).unwrap();
        e.frame(16.0);
        assert_eq!(
            out(&e, "i2/k", "seen"),
            Some(&Value::Undefined),
            "the first copy's write waits for the frame's end"
        );
        e.frame(32.0);
        assert_eq!(out(&e, "i1/k", "seen"), Some(&Value::from("i2/k")), "both write the subflow; the last wins");
        assert_eq!(out(&e, "i2/k", "seen"), Some(&Value::from("i2/k")));
        let u = &e.take_data_updates()[0];
        assert_eq!((u.flow.as_deref(), u.node.as_str()), (Some("s"), "k"));
    }

    #[test]
    fn nodes_read_the_clock_they_are_given() {
        struct Fixed;
        impl Clock for Fixed {
            fn date_now(&mut self) -> f64 {
                42.0
            }
            fn performance_now(&mut self) -> f64 {
                7.0
            }
        }
        let mut e = engine(serde_json::json!([{"id": "a", "type": "constant", "controls": {}}]), serde_json::json!([]))
            .unwrap();
        e.set_clock(Box::new(Fixed));
        e.frame(16.0);
        assert_eq!(out(&e, "a", "now"), Some(&Value::Num(42.0)));
    }

    #[test]
    fn an_engine_can_move_to_another_thread() {
        // A server or a worker runs flows off the main thread: keep every node `Send`.
        fn send<T: Send>() {}
        send::<Engine>();
    }
}
