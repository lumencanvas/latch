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
//! The graph is built from the `Store` (store.rs): the flow as the editor's store holds it, every
//! write to node data in it. Special outputs (`_controlUpdates`, `_preset_code`, `_dynamic*`)
//! write a node's data as `handleSpecialOutputs` does, and a node can write another's (a scene
//! recalled): see [`Engine::write_data`] for when the running graph sees a write
//! ([`DataUpdate`]). Deferred async nodes aren't native yet.

use crate::errors::ErrorEvents;
use crate::flow::{Flow, LoadError};
use crate::graph::{Graph, NodeState, Slot, is_blank_number};
#[cfg(test)]
use crate::graph::{assemble_controls, coerce_to_port_type};
use crate::host::SceneHost;
use crate::net::{Net, NoNet};
use crate::registry::Executors;
use crate::shared::SharedState;
use crate::store::{Store, patch};
use crate::three::Three;
use crate::{Clock, Ctx, Env, Node, NodeError, Outputs, RandomSource, Request, Rng, SystemClock};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

pub use crate::graph::ON_A_LOOP;

/// A Subflow or Replicator node: what it runs is expanded from its data.
fn is_host(ty: &str) -> bool {
    ty == crate::expand::SUBFLOW_INSTANCE_TYPE || ty == crate::expand::REPLICATOR_TYPE
}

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
    /// The flow the graph is built from, as the editor's store holds it.
    store: Store,
    /// This frame's writes to nodes inside subflows, by (subflow, node), with whether each clears
    /// the disabled flag: every copy of the node takes them as the frame ends.
    pending_copies: Vec<((String, String), Map, bool)>,
    /// A write this frame changed a Subflow or Replicator node: the graph rebuilds as it ends.
    rebuild: bool,
    /// The frame's `commitControls` (a node's own overrides kept): applied as the frame ends.
    pending_commits: Vec<(usize, Vec<String>)>,
    /// Those writes, for the host to keep in its flow (see [`Engine::take_data_updates`]).
    data_updates: Vec<DataUpdate>,
    /// The frame under way between [`Engine::begin_frame`] and [`Engine::end_frame`].
    cursor: Option<Cursor>,
    /// What nodes did that a host running some nodes itself must see: see [`Engine::keep_journal`].
    journal: Option<Journal>,
    /// A node still waiting on the host is handed back: see [`Engine::wait_for_answers`].
    patient: bool,
}

/// Why the frame stopped ([`Engine::resume`]).
#[derive(Debug, Clone, PartialEq)]
pub enum Turn {
    /// At a foreign node: the frame goes on once its result is given.
    Foreign(Box<Call>),
    /// At a node of the engine's own whose host has no answer yet ([`Engine::wait_for_answers`]):
    /// the next [`Engine::resume`] runs it again, [`Engine::skip`] leaves it as it is.
    Waiting,
}

/// A foreign node's turn (see [`crate::Node::foreign`]): what its executor gets, as
/// `createExecutionContext` takes it.
#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub node: String,
    pub ty: String,
    /// Read from its wires and coerced to its ports' types, as for any node.
    pub inputs: Map,
    /// Its controls with its overrides laid on top.
    pub controls: Map,
    pub overrides: Option<Map>,
    pub delta_time: f64,
    pub total_time: f64,
    pub frame_count: f64,
    /// Its output ports with a wire (`connectedOutputs`).
    pub wired: Vec<String>,
}

/// Where a frame is in its run order (`run_all`'s loop, kept between calls so the frame can stop
/// at a foreign node and go on when its result comes).
struct Cursor {
    k: usize,
    /// After a rebuild: the ids of the frame's order still to run.
    left: Option<VecDeque<String>>,
    /// The data copies and hosts have in the rebuilt graph, theirs again as the frame ends.
    restore: Vec<(String, Map, Map, String)>,
    delta: f64,
    total: f64,
    /// The foreign node whose result is awaited.
    pending: Option<usize>,
    /// The node to run again: it was waiting on the host.
    again: Option<usize>,
    /// Every node of the frame has run.
    done: bool,
}

/// What the engine's own nodes did that a host must mirror where it keeps the same state: the
/// overrides they set and cleared, and the errors they threw (the runtime store lists those).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Journal {
    pub overrides: Vec<OverrideChange>,
    /// (node, message) for each executor that threw (`err.message`, maybe empty).
    pub thrown: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum OverrideChange {
    Set { node: String, control: String, value: Value },
    Clear { node: String, control: String },
}

/// A write to a node's saved data (its special outputs, `handleSpecialOutputs`; a scene a node
/// recalled; a commit of its overrides): what the browser writes into the flow. A host that edits
/// the flow keeps it there, or the next [`Engine::update_graph`] would put the old data back.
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
        let store = Store::new(flow, subflows, &*make);
        let graph = Graph::build(&store.flow, &store.subflows, &*make)?;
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
            store,
            pending_copies: Vec::new(),
            rebuild: false,
            pending_commits: Vec::new(),
            data_updates: Vec::new(),
            cursor: None,
            journal: None,
            patient: false,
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
    /// The flows are taken as a load replaces them: subflows and the nodes that run them are put in
    /// step, as the editor does on a load (wires it removed with a port earlier stay removed, to
    /// come back with it).
    ///
    /// On an error (a node saved at an older version, an id taken twice) nothing changes.
    pub fn update_graph(&mut self, flow: &Flow, subflows: &[Flow]) -> Result<(), LoadError> {
        let store = self.store.replaced(flow, subflows, &*self.make);
        self.install(store)
    }

    /// [`Engine::update_graph`] for a host whose own store is the editor's (the browser app): the
    /// flows are taken as given, the editor's sync not run again (it ran there, when it had to).
    pub fn replace_graph(&mut self, flow: &Flow, subflows: &[Flow]) -> Result<(), LoadError> {
        let store = self.store.given(flow, subflows, &*self.make);
        self.install(store)
    }

    /// [`Engine::update_graph`] for an edit of the running flow alone: the subflows stay as the
    /// engine holds them (with the writes to their nodes), as the editor's store keeps them, and
    /// the editor's sync runs only if the edit changes what it depends on (a Subflow or
    /// Replicator node added, or given another subflow).
    pub fn update_flow(&mut self, flow: &Flow) -> Result<(), LoadError> {
        let store = self.store.edited(flow, &*self.make);
        self.install(store)
    }

    /// Run `store`'s flows from here on: the graph edit [`Engine::update_graph`] describes.
    fn install(&mut self, store: Store) -> Result<(), LoadError> {
        let mut next = Graph::build(&store.flow, &store.subflows, &*self.make)?;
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
        // A node's dispose may let go of overrides it set (Scene Morph).
        let mut released = Vec::new();
        for s in &mut old.slots {
            if let Some(n) = s.state.node.as_mut() {
                n.dispose(self.net.as_mut());
                released.extend(n.release_overrides());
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
            self.shared.gc_places(&|flow, node| store.holds(flow, node), self.net.as_mut());
            self.overrides.retain(|id, _| valid.contains(id.as_str()));
            self.dormant.retain(|(id, _), n| {
                let keep = valid.contains(id.as_str());
                if !keep {
                    n.dispose(self.net.as_mut());
                    released.extend(n.release_overrides());
                }
                keep
            });
        }
        drop(valid);
        for (node, control) in released {
            self.release(&node, &control);
        }
        self.graph = next;
        self.store = store;
        self.report_loops();
        Ok(())
    }

    /// `stop()`: every node's state is disposed (fresh executors for the next run). Error badges
    /// stay: the runtime store's `stop()` keeps its node metrics, so a badge lasts until the node
    /// next runs (and a node on a loop, which never runs, keeps its badge).
    pub fn stop(&mut self) {
        let mut released = Vec::new();
        for s in &mut self.graph.slots {
            if let Some(n) = s.state.node.as_mut() {
                n.dispose(self.net.as_mut());
                released.extend(n.release_overrides());
            }
            s.state = NodeState { node: self.make.create(&s.ty), error: s.state.error.take(), ..NodeState::default() };
        }
        self.graph.instances.iter_mut().for_each(|s| s.outputs = None);
        self.stale.clear();
        self.frame_count = 0.0;
        self.events.dispose_all();
        self.shared.dispose_all(self.net.as_mut());
        for n in self.dormant.values_mut() {
            n.dispose(self.net.as_mut());
            released.extend(n.release_overrides());
        }
        self.dormant.clear();
        for (node, control) in released {
            self.release(&node, &control);
        }
        self.cursor = None;
    }

    /// A live host waiting for the next frame (or, after Stop, for [`Engine::busy`] work to end),
    /// at clock reading `now_ms`: shared state handles what arrived (see
    /// [`crate::shared::Shared::between_frames`]).
    pub fn between_frames(&mut self, now_ms: f64) {
        let now = now_ms - self.start_ms;
        self.net.between_frames(now);
        self.shared.between_frames(self.net.as_mut(), now);
        for slot in &mut self.graph.slots {
            if let Some(node) = slot.state.node.as_mut() {
                node.between_frames(self.net.as_mut(), now);
            }
        }
    }

    /// Work Stop set going is still running (a CONDUYT board's cleanup draining, a Bluetooth
    /// chain a node left).
    pub fn busy(&self) -> bool {
        self.shared.busy() || self.net.busy()
    }

    /// One frame at clock reading `now_ms` (`executeFrame`): delta from the last frame, clamped;
    /// every node in run order.
    pub fn frame(&mut self, now_ms: f64) {
        self.begin_frame(now_ms);
        // A host that gives no results runs no foreign node (a registry's foreign nodes, made for
        // one that does, have no outputs here, as a type with no executor has none).
        while self.resume().is_some() {
            self.skip();
        }
        self.end_frame();
    }

    /// [`Engine::frame`] for a host that runs some nodes itself: the frame's start. Then
    /// [`Engine::resume`] until it returns none, giving each foreign node's result as it comes
    /// ([`Engine::give`]), and [`Engine::end_frame`].
    pub fn begin_frame(&mut self, now_ms: f64) {
        let raw = if self.last_frame_ms > 0.0 { (now_ms - self.last_frame_ms) / 1000.0 } else { 1.0 / 60.0 };
        let delta = if raw > MAX_FRAME_DELTA { MAX_FRAME_DELTA } else { raw };
        self.last_frame_ms = now_ms;
        self.frame_count += 1.0;
        self.clock.frame(now_ms);
        self.net.frame(now_ms);
        let total = (now_ms - self.start_ms) / 1000.0;
        self.shared.frame_start(self.net.as_mut(), now_ms - self.start_ms);
        self.shared.begin_frame();
        self.cursor = Some(Cursor {
            k: 0,
            left: None,
            restore: Vec::new(),
            delta,
            total,
            pending: None,
            again: None,
            done: false,
        });
    }

    /// Run frames as the TypeScript engine does, which awaits each node: one still waiting on the
    /// host ([`crate::net::Net::waiting`]) stops the frame ([`Turn::Waiting`]) for the caller to let
    /// the answer come. Off, the frame goes on and the node looks again in the next, so a camera's
    /// prompt doesn't hold up the flow.
    pub fn wait_for_answers(&mut self, on: bool) {
        self.patient = on;
    }

    /// The frame's nodes in run order up to the next foreign one, whose call it returns (the
    /// engine waits for its result); none once every node has run, or with no frame begun.
    pub fn resume(&mut self) -> Option<Turn> {
        let mut c = self.cursor.take()?;
        if c.done || c.pending.is_some() {
            self.cursor = Some(c);
            return None;
        }
        loop {
            let Some(i) = c.again.take().or_else(|| self.next_in_order(&mut c)) else {
                self.restore_held(&mut c);
                c.done = true;
                self.cursor = Some(c);
                return None;
            };
            if self.graph.slots[i].state.node.as_ref().is_some_and(|n| n.foreign()) {
                let call = self.call_for(i, c.delta, c.total);
                c.pending = Some(i);
                self.cursor = Some(c);
                return Some(Turn::Foreign(Box::new(call)));
            }
            self.run_node(i, c.delta, c.total);
            if self.patient && self.net.waiting() {
                c.again = Some(i);
                self.cursor = Some(c);
                return Some(Turn::Waiting);
            }
            self.after_node(&mut c);
        }
    }

    /// The foreign node [`Engine::resume`] handed out returned (or threw): taken as a native
    /// node's result is (its outputs, soft error and badge, its special outputs' writes).
    pub fn give(&mut self, result: Result<Outputs, NodeError>) {
        let Some(mut c) = self.cursor.take() else { return };
        if let Some(i) = c.pending.take() {
            self.finish(i, result, Vec::new());
            self.after_node(&mut c);
        }
        self.cursor = Some(c);
    }

    /// The foreign node handed out isn't run: no outputs, as for a type with no executor. A node
    /// that was waiting stays as its last run left it.
    pub fn skip(&mut self) {
        let Some(mut c) = self.cursor.take() else { return };
        c.pending = None;
        if c.again.take().is_some() {
            self.after_node(&mut c);
        }
        self.cursor = Some(c);
    }

    /// The frame's end: what `executeFrame` does after its loop. A frame stopped short (a host
    /// leaving it before [`Engine::resume`] returned none) ends with its nodes left unrun.
    pub fn end_frame(&mut self) {
        let Some(mut c) = self.cursor.take() else { return };
        if !c.done {
            self.restore_held(&mut c);
        }
        self.shared.end_frame();
        self.fold_subflow_instances();
        self.apply_data_updates();
        self.after_frame();
    }

    /// A frame is under way (begun and not ended).
    pub fn in_frame(&self) -> bool {
        self.cursor.is_some()
    }

    /// A deferred foreign node's result, landing after the frame that set it going (`.then` of
    /// its promise): taken as [`Engine::give`] takes one, its writes applied at once. False when
    /// no node has that id now.
    pub fn late(&mut self, id: &str, result: Result<Outputs, NodeError>) -> bool {
        let Some(i) = self.graph.slot(id) else { return false };
        self.finish(i, result, Vec::new());
        if self.cursor.is_none() {
            self.apply_data_updates();
        }
        true
    }

    /// The host's three.js objects with the flow's 3D ones, for a host that has any
    /// ([`crate::host::SceneHost`]).
    pub fn scene<R>(&mut self, f: impl FnOnce(&mut dyn SceneHost, &mut Three) -> R) -> Option<R> {
        Some(f(self.net.scene_host()?, self.shared.get::<Three>()))
    }

    /// Keep a [`Journal`] of what the engine's own nodes do that a host keeping the same state
    /// must mirror (see [`Engine::take_journal`]).
    pub fn keep_journal(&mut self) {
        self.journal.get_or_insert_with(Journal::default);
    }

    /// The journal since last asked (empty unless kept).
    pub fn take_journal(&mut self) -> Journal {
        self.journal.as_mut().map(std::mem::take).unwrap_or_default()
    }

    /// What a foreign node's executor gets, as [`Engine::run_node`] would build its context.
    fn call_for(&self, i: usize, delta: f64, total: f64) -> Call {
        let inputs = self.graph.read_inputs(i);
        let s = &self.graph.slots[i];
        let overrides = self.overrides.get(s.id.as_str()).cloned();
        let mut controls = s.controls.clone();
        if let Some(o) = &overrides {
            for (key, value) in o {
                if !is_blank_number(s.def, key, value) {
                    controls.insert(key.clone(), value.clone());
                }
            }
        }
        Call {
            node: s.id.clone(),
            ty: s.ty.clone(),
            inputs,
            controls,
            overrides,
            delta_time: delta,
            total_time: total,
            frame_count: self.frame_count,
            wired: self.graph.wired_out[i].clone(),
        }
    }

    /// [`Node::after_frame`] on every node, in run order, then the shared modules': what lands
    /// after `executeFrame`. A host whose answers come between frames has it run again as the next
    /// begins.
    pub fn after_frame(&mut self) {
        let order = self.graph.order.clone();
        for i in order {
            if let Some(node) = self.graph.slots[i].state.node.as_mut() {
                node.after_frame(self.net.as_mut());
            }
        }
        self.shared.after_frame(self.net.as_mut());
        // No node's run to fail with it.
        self.net.fault();
    }

    /// The next node of the frame's run order (`executeFrame`'s loop). A write that changes what a
    /// Subflow or Replicator node expands to rebuilds the graph as soon as the writing node returns
    /// (see [`Engine::after_node`]): the editor's watcher runs before the frame's next node. The
    /// frame goes on through the order it started with, skipping nodes gone.
    fn next_in_order(&self, c: &mut Cursor) -> Option<usize> {
        loop {
            match c.left.as_mut() {
                None => {
                    let i = *self.graph.order.get(c.k)?;
                    c.k += 1;
                    return Some(i);
                }
                Some(q) => {
                    let id = q.pop_front()?;
                    if let Some(i) = self.graph.slot(&id) {
                        return Some(i);
                    }
                }
            }
        }
    }

    /// After each node: a write that changed a Subflow or Replicator node rebuilds the graph now.
    /// Each copy and host left keeps the data it started the frame with (the browser runs the
    /// frame's snapshot of its node objects), read through the new graph's wires; their new data
    /// is theirs as the frame ends ([`Engine::restore_held`]).
    fn after_node(&mut self, c: &mut Cursor) {
        if !std::mem::take(&mut self.rebuild) {
            return;
        }
        let rest = c
            .left
            .take()
            .unwrap_or_else(|| self.graph.order[c.k..].iter().map(|&j| self.graph.slots[j].id.clone()).collect());
        let held: Vec<(String, Map, Map, String)> = rest
            .iter()
            .filter_map(|id| {
                let s = &self.graph.slots[self.graph.slot(id)?];
                (s.origin.is_some() || is_host(&s.ty))
                    .then(|| (id.clone(), s.controls.clone(), s.saved.clone(), s.label.clone()))
            })
            .collect();
        self.rebuild_from_store();
        c.restore.clear();
        for (id, controls, saved, label) in held {
            if let Some(j) = self.graph.slot(&id) {
                let s = &mut self.graph.slots[j];
                let new = (
                    std::mem::replace(&mut s.controls, controls),
                    std::mem::replace(&mut s.saved, saved),
                    std::mem::replace(&mut s.label, label),
                );
                c.restore.push((id, new.0, new.1, new.2));
            }
        }
        c.left = Some(rest);
    }

    /// The frame's held copies and hosts take their new data back.
    fn restore_held(&mut self, c: &mut Cursor) {
        for (id, controls, saved, label) in std::mem::take(&mut c.restore) {
            if let Some(j) = self.graph.slot(&id) {
                let s = &mut self.graph.slots[j];
                (s.controls, s.saved, s.label) = (controls, saved, label);
            }
        }
    }

    /// The graph rebuilt from the store, as the editor's watcher rebuilds it after a write. From
    /// flows a build already took: only a write making two nodes one id is refused, and then the
    /// graph stays as it was. No sync: nothing written while running moves what it reads (a
    /// scene leaves out `subflowId`, a recall writes only the running flow's nodes, and port
    /// nodes never write their own data).
    fn rebuild_from_store(&mut self) {
        let store = self.store.clone();
        let _ = self.install(store);
    }

    /// `updateNodeData(node, data)` (`flow` None: a node of the running flow) or
    /// `updateNodeDataInFlow(flow, node, data)`: the store takes the write at once, and the running
    /// graph as the editor's does:
    /// - a node of the flow takes it at once (the browser runs the store's own node objects): it
    ///   sees it from its next run, later this frame if it runs later;
    /// - a node inside a subflow: every copy of it, as the frame ends (the editor's watcher
    ///   rebuilds the graph from the subflow; the frame runs its old copies to its end);
    /// - a Subflow or Replicator node: the graph rebuilds from the store (what the node expands to
    ///   may have changed) once the writing node returns, or, for a write as the frame ends (a
    ///   commit), then (see [`Engine::run_all`]).
    ///
    /// A node the flow doesn't have takes nothing.
    fn write_data(&mut self, flow: Option<&str>, node: &str, data: Map) {
        let Some(w) = self.store.write(flow, node, data) else { return };
        if w.hosts {
            self.rebuild = true;
        } else {
            match flow {
                None => {
                    if let Some(i) = self.graph.slot(node).filter(|&i| self.graph.slots[i].origin.is_none()) {
                        let s = &mut self.graph.slots[i];
                        if let Some(label) = patch(&mut s.saved, &w.data, w.clears_disabled) {
                            s.label = label;
                        }
                        s.controls = crate::graph::assemble_controls(s.def, &s.saved);
                    }
                }
                Some(f) => {
                    self.pending_copies.push(((f.to_owned(), node.to_owned()), w.data.clone(), w.clears_disabled))
                }
            }
        }
        self.data_updates.push(DataUpdate { flow: flow.map(str::to_owned), node: node.to_owned(), data: w.data });
    }

    /// The frame's end, as the editor's watcher reacts to its writes: commits are written, copies
    /// of nodes written inside subflows take their writes, and a Subflow or Replicator node written
    /// rebuilds the graph.
    fn apply_data_updates(&mut self) {
        // `commit(nodeId, id)` (stores/bindings.ts): an override still held is dropped and
        // written into the node's data; one already gone writes nothing.
        for (i, keys) in std::mem::take(&mut self.pending_commits) {
            let (id, origin) = (self.graph.slots[i].id.clone(), self.graph.slots[i].origin.clone());
            let mut data = Map::new();
            for k in keys {
                if let Some(v) = self.overrides.get(&id).and_then(|o| o.get(&k)).cloned() {
                    self.release(&id, &k);
                    data.insert(k, v);
                }
            }
            if !data.is_empty() {
                match origin {
                    Some((f, n)) => self.write_data(Some(&f), &n, data),
                    None => self.write_data(None, &id, data),
                }
            }
        }
        for (origin, data, clears_disabled) in std::mem::take(&mut self.pending_copies) {
            for s in self.graph.slots.iter_mut().filter(|s| s.origin.as_ref() == Some(&origin)) {
                if let Some(label) = patch(&mut s.saved, &data, clears_disabled) {
                    s.label = label;
                }
                s.controls = crate::graph::assemble_controls(s.def, &s.saved);
            }
        }
        if std::mem::take(&mut self.rebuild) {
            self.rebuild_from_store();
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
        let Slot { state, controls, id, def, origin, .. } = &mut self.graph.slots[i];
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
        // `placeOfNode`: an expanded node's place in its subflow, else its own in the flow running.
        let place =
            origin.as_ref().map_or((self.store.flow.id.as_str(), id.as_str()), |(f, n)| (f.as_str(), n.as_str()));
        let mut ctx = Ctx::running(id, &inputs, controls, overrides, edges, env)
            .with_scenes(self.store.scenes())
            .at(Some(place))
            .wired(&self.graph.wired_out[i]);
        let result = node.as_mut().expect("checked above").run(&mut ctx);
        let requests = ctx.take_requests();
        let fault = self.net.fault();
        let result = result.and_then(|out| fault.map_or(Ok(out), |e| Err(NodeError::new(e))));
        self.finish(i, result, requests);
    }

    /// A node's result taken: its outputs, soft error and badge, then what it asked of overrides
    /// and data, then what its special outputs write.
    fn finish(&mut self, i: usize, result: Result<Outputs, NodeError>, requests: Vec<Request>) {
        let mut special = None;
        let error = match result {
            Ok(out) => {
                special = special_updates(&out);
                // A soft error: a non-empty string `error` output, else a non-empty `_error`.
                let soft = match (out.get("error"), out.get("_error")) {
                    (Some(Value::Str(e)), _) if !e.is_empty() => Some(e.clone()),
                    (_, Some(Value::Str(e))) if !e.is_empty() => Some(e.clone()),
                    _ => None,
                };
                self.graph.slots[i].state.outputs = Some(out);
                soft
            }
            // `err.message || 'error'` for the event; the node's last error keeps the message.
            Err(e) => {
                if let Some(j) = self.journal.as_mut() {
                    j.thrown.push((self.graph.slots[i].id.clone(), e.0.clone()));
                }
                Some(e.0)
            }
        };
        let event = error.as_deref().map(|e| if e.is_empty() { "error" } else { e });
        let event = event.map(str::to_owned);
        self.graph.slots[i].state.error = error;
        self.report_error(i, event.as_deref());
        // What the node asked of overrides and data takes effect as it returns (its commits wait
        // for the frame's end), then what its special outputs write (`handleSpecialOutputs`).
        for r in requests {
            match r {
                Request::SetOverride { node, control, value } => {
                    if let Some(j) = self.journal.as_mut() {
                        j.overrides.push(OverrideChange::Set {
                            node: node.clone(),
                            control: control.clone(),
                            value: value.clone(),
                        });
                    }
                    self.set_override(&node, &control, value)
                }
                Request::ClearOverride { node, control } => self.release(&node, &control),
                Request::Commit(keys) => self.pending_commits.push((i, keys)),
                Request::WriteData { node, data } => self.write_data(None, &node, data),
            }
        }
        if let Some(data) = special {
            match self.graph.slots[i].origin.clone() {
                Some((f, n)) => self.write_data(Some(&f), &n, data),
                None => {
                    let id = self.graph.slots[i].id.clone();
                    self.write_data(None, &id, data);
                }
            }
        }
    }

    /// An override the engine's own node clears (asked, let go of as it's disposed, or committed
    /// into its data).
    fn release(&mut self, node: &str, control: &str) {
        if let Some(j) = self.journal.as_mut() {
            j.overrides.push(OverrideChange::Clear { node: node.to_owned(), control: control.to_owned() });
        }
        self.clear_override(node, Some(control));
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

    /// A node's button pressed, as a click in the editor presses it (`takePress` sees it in the
    /// node's next run): what a host with no editor does for a flag such as `--press`. False when
    /// no node has that id.
    pub fn press(&mut self, node: &str, button: &str) -> bool {
        let Some(&i) = self.graph.index.get(node) else { return false };
        self.graph.slots[i].state.edges.press(button);
        true
    }

    /// `clearAllOverrides`.
    pub fn clear_all_overrides(&mut self) {
        self.overrides.clear();
    }

    /// The flow's shared `T` (the 3D objects' store, for one), if a node has made it.
    pub fn shared<T: crate::shared::Shared>(&self) -> Option<&T> {
        self.shared.peek::<T>()
    }

    /// A node's last outputs (`getNodeOutputs`); for a visible subflow instance, what it shows.
    pub fn outputs(&self, id: &str) -> Option<&Outputs> {
        match self.graph.slot(id) {
            Some(i) => self.graph.slots[i].state.outputs.as_ref(),
            // A node or instance since removed shows what it last gave until Stop or Play
            // (`nodeOutputs` keeps them).
            None => self.graph.instance(id).and_then(|s| s.outputs.as_ref()).or_else(|| self.stale.get(id)),
        }
    }

    /// Every value the engine holds where a host can find it again: each node's outputs (a removed
    /// node's until Stop or Play), each visible subflow instance's, and the overrides. A host that
    /// gives nodes values only it can hold (the browser's `handle:js#<n>`) keeps those still here.
    pub fn held_values(&self) -> impl Iterator<Item = &Value> {
        let g = &self.graph;
        g.slots
            .iter()
            .filter_map(|s| s.state.outputs.as_ref())
            .chain(g.instances.iter().filter_map(|s| s.outputs.as_ref()))
            .chain(self.stale.values())
            .chain(self.overrides.values())
            .flat_map(|m| m.values())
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
    /// Each wire between two nodes: source, target and the target's port.
    pub fn wires_to_ports(&self) -> impl Iterator<Item = (&str, &str, &str)> {
        let g = &self.graph;
        g.wires_into.iter().enumerate().flat_map(move |(t, ws)| {
            ws.iter().map(move |w| (g.slots[w.source].id.as_str(), g.slots[t].id.as_str(), w.target_port.as_str()))
        })
    }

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
            fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, _net: &mut dyn crate::net::Net) {
                let seen = |n: &str| if alive("f", n) { "kept" } else { "gone" };
                self.0.push(format!("places a:{} b:{} other-flow:{}", seen("a"), seen("b"), alive("g", "a")));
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
        // One that removes b does, over the ids left, and over the places the flows still hold.
        e.update_graph(&flow(&["a", "c"]), &[]).unwrap();
        assert_eq!(
            e.shared.get::<Log>().0,
            ["start", "begin", "run:a", "end", "gc", "places a:kept b:gone other-flow:false"]
        );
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
