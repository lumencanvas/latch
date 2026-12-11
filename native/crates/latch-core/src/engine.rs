//! Runs a flow frame by frame. Mirrors `engine/ExecutionEngine.ts` (`executeFrame`,
//! `executeNode`), `engine/graphIndex.ts` (the run order and how inputs are read from wires) and
//! `engine/context.ts` `coerceToPortType`. Subflows are expanded first (`expand.rs`), and each
//! visible instance shows its Subflow Outputs' values. Deferred async nodes, overrides and the
//! `_controlUpdates`-style special outputs come later in N1; no ported node uses them yet.

use crate::errors::ErrorEvents;
use crate::flow::{Flow, LoadError};
use crate::registry::Executors;
use crate::shared::SharedState;
use crate::{Clock, Ctx, EdgeState, Node, Outputs, RandomSource, Rng, SystemClock};
use latch_defs::NodeDef;
use latch_value::number::{js_trim, number_to_string};
use latch_value::{Map, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

/// Largest delta (seconds) one frame may report (`MAX_FRAME_DELTA`): a stall doesn't jump time-
/// based nodes forward by seconds.
pub const MAX_FRAME_DELTA: f64 = 0.25;

struct Slot {
    id: String,
    ty: String,
    /// What the node is called on the canvas: a label given in the layout, else its name.
    label: String,
    def: Option<&'static NodeDef>,
    /// Definition defaults overlaid with the saved controls: what `ctx.controls` holds.
    controls: Map,
    node: Option<Box<dyn Node>>,
    edges: EdgeState,
}

struct Wire {
    source: usize,
    source_port: String,
    target_port: String,
    /// The target's definition of the port it goes into (its type, whether it collects), found
    /// once here rather than on every frame.
    port: Option<&'static latch_defs::Port>,
}

pub struct Engine {
    slots: Vec<Slot>,
    /// Node id → its slot.
    index: HashMap<String, usize>,
    /// Whether each slot is in the run order (false: on a wiring loop, or after one).
    runs: Vec<bool>,
    /// Indices into `slots`, in run order. Nodes on a wiring loop, and after one, are left out.
    order: Vec<usize>,
    /// For each node, the wires into it, in the flow's edge order (the last wire wins).
    wires_into: Vec<Vec<Wire>>,
    /// Each node's last outputs. A node that throws keeps its previous ones.
    outputs: Vec<Option<Outputs>>,
    /// Each node's error badge (the runtime store's `lastError`): what it threw, else the soft
    /// error it returned (`error`, then `_error`), else none; the loop message for a node on one.
    errors: Vec<Option<String>>,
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
    /// Runtime overrides by node id (`engine/overrides.ts`: scene morphs, MIDI CC, recorded
    /// motion), laid over a node's controls each run and ranked above a wired input by the
    /// context's readers. Held by id, as the TypeScript's module map is: an id not in the graph
    /// keeps its overrides for when it is; Stop keeps them; an edit that removes ids drops theirs.
    overrides: HashMap<String, Map>,
    /// The state of a node whose type changed, by (id, type): `defineNodeState` stores are per
    /// type and keyed by id, so changing a node back finds its old state. Dropped when the id goes
    /// and on Stop.
    dormant: HashMap<(String, String), Box<dyn Node>>,
    /// Each visible subflow instance, folded at the end of every frame (`foldSubflowInstances`).
    instances: Vec<Instance>,
    /// Each visible Replicator that made copies (it runs as itself) and the nodes in its copies.
    replicators: Vec<(usize, Vec<usize>)>,
    /// Outputs of nodes since removed: `nodeOutputs` keeps them until Stop or Play, and a node
    /// added back under the same id shows them until it runs.
    stale: HashMap<String, Outputs>,
}

/// A visible subflow instance: it never runs; it shows what ran inside it.
struct Instance {
    id: String,
    /// Its output ports, and the Subflow Output node behind each.
    ports: Vec<(String, usize)>,
    /// The nodes that run inside it, in expansion order.
    members: Vec<usize>,
    /// Its outputs: the defined `value` of each port's Subflow Output.
    outputs: Option<Outputs>,
    /// The first error inside it, as `<node>: <error>`.
    error: Option<String>,
}

/// What a node on a wiring loop reports (ExecutionEngine's `ON_A_LOOP`).
pub const ON_A_LOOP: &str = "Not running: it's on a wiring loop, or after one. Take out a wire of the loop, or carry the value with Send and Receive.";

/// `coerceToPortType`: only primitive number/boolean/string ports, only on a type mismatch.
pub fn coerce_to_port_type(value: &Value, port_type: Option<&str>) -> Value {
    match (port_type, value) {
        (Some("number"), Value::Bool(b)) => Value::Num(f64::from(u8::from(*b))),
        (Some("boolean"), Value::Num(n)) => Value::Bool(*n != 0.0),
        (Some("string"), Value::Num(n)) => Value::Str(number_to_string(*n)),
        (Some("string"), Value::Bool(b)) => Value::Str(b.to_string()),
        _ => value.clone(),
    }
}

/// `isBlankNumber`: a number or slider control given blank text, which runs on what's below it.
fn is_blank_number(def: Option<&NodeDef>, key: &str, value: &Value) -> bool {
    matches!(value, Value::Str(s) if js_trim(s).is_empty())
        && def.and_then(|d| d.control(key)).is_some_and(|c| c.ty == "number" || c.ty == "slider")
}

/// The controls `executeNode` builds: every definition default, then the saved values, except
/// unset ones and blank numbers, which run on the default.
fn assemble_controls(def: Option<&NodeDef>, saved: &Map) -> Map {
    let mut controls = def.map(NodeDef::default_controls).unwrap_or_default();
    for (key, value) in saved {
        if *value != Value::Undefined && !is_blank_number(def, key, value) {
            controls.insert(key.clone(), value.clone());
        }
    }
    controls
}

impl Engine {
    /// Build the engine for a flow that runs no subflows (see [`Engine::with_subflows`]).
    pub fn new(flow: &Flow, make: impl Executors + 'static) -> Result<Engine, LoadError> {
        Engine::with_subflows(flow, &[], make)
    }

    /// Build the engine for a flow, its Subflow and Replicator nodes running `subflows` (only those
    /// marked as subflows). Fails for a node saved at an older data version than its definition's:
    /// the TypeScript side migrates it on load, and migrations aren't native yet.
    pub fn with_subflows(flow: &Flow, subflows: &[Flow], make: impl Executors + 'static) -> Result<Engine, LoadError> {
        Engine::build(flow, subflows, Arc::new(make))
    }

    fn build(flow: &Flow, subflows: &[Flow], make: Arc<dyn Executors>) -> Result<Engine, LoadError> {
        let resolve = |id: &str| subflows.iter().find(|f| f.is_subflow && f.id == id);
        let mut budget = crate::expand::MAX_EXPANDED_NODES;
        let expanded = crate::expand::expand(&flow.nodes, &flow.edges, &resolve, &[], &mut budget);
        let mut slots = Vec::with_capacity(expanded.nodes.len());
        for n in &expanded.nodes {
            let def = latch_defs::get(&n.ty);
            let mut saved = n.controls.clone();
            if let Some(d) = def {
                if n.version < d.data_version {
                    return Err(LoadError::NeedsMigration {
                        node: n.id.clone(),
                        ty: n.ty.clone(),
                        saved: n.version,
                        current: d.data_version,
                    });
                }
                // Data from a newer LATCH keeps its version for the next save (docToFlowState).
                if n.version > d.data_version {
                    saved.insert("_savedVersion".into(), Value::Num(f64::from(n.version)));
                }
            }
            // `docToFlowState`: `layout.label ?? def.name ?? 'Unknown: <type>'`
            let label =
                n.label.clone().or_else(|| def.map(|d| d.name.clone())).unwrap_or_else(|| format!("Unknown: {}", n.ty));
            slots.push(Slot {
                id: n.id.clone(),
                ty: n.ty.clone(),
                label,
                def,
                controls: assemble_controls(def, &saved),
                node: make.create(&n.ty),
                edges: EdgeState::default(),
            });
        }
        let mut ids: HashMap<&str, usize> = HashMap::with_capacity(expanded.nodes.len());
        for (i, n) in expanded.nodes.iter().enumerate() {
            // A node whose own id is an expanded one (`i1/mul` beside instance `i1`): the browser's
            // id maps let the last win and send the instance's wires astray. Refused here, as a file
            // the editor can't make; everything after relies on one node per id.
            if ids.insert(n.id.as_str(), i).is_some() {
                return Err(LoadError::Malformed(format!("two nodes have the id {} once subflows are expanded", n.id)));
            }
        }

        let mut wires_into: Vec<Vec<Wire>> = (0..slots.len()).map(|_| Vec::new()).collect();
        // Kahn's algorithm, as graphIndex.ts runs it: in-degrees, then a queue seeded in node order.
        let mut in_degree = vec![0usize; slots.len()];
        let mut adjacency: Vec<Vec<usize>> = (0..slots.len()).map(|_| Vec::new()).collect();
        for e in &expanded.edges {
            let (Some(&s), Some(&t)) = (ids.get(e.source.as_str()), ids.get(e.target.as_str())) else { continue };
            let port = slots[t].def.and_then(|d| d.input(&e.target_port));
            wires_into[t].push(Wire {
                source: s,
                source_port: e.source_port.clone(),
                target_port: e.target_port.clone(),
                port,
            });
            // A wire into a feedback input is read from the previous frame: no ordering constraint.
            let feedback = port.is_some_and(|p| p.feedback);
            if !feedback {
                adjacency[s].push(t);
                in_degree[t] += 1;
            }
        }
        let mut queue: VecDeque<usize> = (0..slots.len()).filter(|&i| in_degree[i] == 0).collect();
        let mut order = Vec::with_capacity(slots.len());
        while let Some(i) = queue.pop_front() {
            order.push(i);
            for &n in &adjacency[i] {
                in_degree[n] -= 1;
                if in_degree[n] == 0 {
                    queue.push_back(n);
                }
            }
        }

        // `instanceMembers`: the expanded nodes of each visible instance or Replicator, by owner
        // in first-seen order.
        let mut members: Vec<(&str, Vec<usize>)> = Vec::new();
        for (id, owner) in &expanded.owner {
            let Some(&n) = ids.get(id.as_str()) else { continue };
            match members.iter_mut().find(|(o, _)| o == owner) {
                Some((_, list)) => list.push(n),
                None => members.push((owner.as_str(), vec![n])),
            }
        }
        let members_of =
            |owner: &str| members.iter().find(|(o, _)| *o == owner).map(|(_, m)| m.clone()).unwrap_or_default();
        let instances = expanded
            .instance_outputs
            .iter()
            .map(|(id, ports)| Instance {
                id: id.clone(),
                ports: ports.iter().filter_map(|(p, n)| Some((p.clone(), *ids.get(n.as_str())?))).collect(),
                members: members_of(id),
                outputs: None,
                error: None,
            })
            .collect::<Vec<_>>();
        let replicators = members
            .iter()
            .filter(|(owner, _)| !expanded.instance_outputs.iter().any(|(i, _)| i == owner))
            .filter_map(|(owner, list)| Some((*ids.get(owner)?, list.clone())))
            .collect::<Vec<_>>();
        let count = slots.len();
        let mut runs = vec![false; slots.len()];
        order.iter().for_each(|&i| runs[i] = true);
        let mut engine = Engine {
            slots,
            order,
            wires_into,
            runs,
            index: ids.iter().map(|(k, &v)| ((*k).to_owned(), v)).collect(),
            outputs: vec![None; count],
            errors: vec![None; count],
            make,
            start_ms: 0.0,
            last_frame_ms: 0.0,
            frame_count: 0.0,
            random: Box::new(Rng::new(0)),
            clock: Box::new(SystemClock::default()),
            events: ErrorEvents::new(),
            shared: SharedState::new(),
            overrides: HashMap::new(),
            dormant: HashMap::new(),
            instances,
            replicators,
            stale: HashMap::new(),
        };
        // A node on a wiring loop, or after one, never runs: say so as its error.
        for i in 0..engine.slots.len() {
            if !engine.runs[i] {
                engine.report_error(i, Some(ON_A_LOOP));
                engine.errors[i] = Some(ON_A_LOOP.into());
            }
        }
        Ok(engine)
    }

    /// `reportNodeError` with `errorInfo(node)`: the label, or the type when the label is empty.
    fn report_error(&mut self, i: usize, message: Option<&str>) {
        let Slot { id, ty, label, .. } = &self.slots[i];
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

    /// `start()`: time counts from `now_ms`, the frame count restarts and old outputs go.
    pub fn start(&mut self, now_ms: f64) {
        self.start_ms = now_ms;
        self.last_frame_ms = 0.0;
        self.frame_count = 0.0;
        self.outputs.iter_mut().for_each(|o| *o = None);
        self.instances.iter_mut().for_each(|s| s.outputs = None);
        self.stale.clear();
        self.shared.on_start();
    }

    /// `updateGraph`: the flow was edited while it runs (a node or wire added or removed, a control
    /// changed). The order and wires are rebuilt; everything kept per node id survives for the ids
    /// still there, and goes, with the node's state disposed, for the ids that aren't:
    /// - a node's state. A node whose type changed starts fresh, and its old state waits
    ///   (`dormant`): `defineNodeState` stores are per type and keyed by id, so changing it back
    ///   finds the state where it was;
    /// - its trigger edges and error badge (a node now on a loop gets the loop's);
    /// - control values that didn't change keep their references, as the editor keeps an untouched
    ///   node's data (a Constant's list stays `===` itself);
    /// - its outputs, which `nodeOutputs` keeps even for removed ids (see `stale`), a subflow
    ///   instance's included, whichever way an id turns between a node and an instance;
    /// - the error events' current errors (`gc`, no event), the clocks and the frame count;
    /// - overrides, and the shared state, whose `gc` runs when an id went (as
    ///   `defineLifecycle`'s does).
    ///
    /// On an error (a node saved at an older version) nothing changes.
    pub fn update_graph(&mut self, flow: &Flow, subflows: &[Flow]) -> Result<(), LoadError> {
        let mut next = Engine::build(flow, subflows, Arc::clone(&self.make))?;
        let mut old_slots: Vec<Option<Slot>> = std::mem::take(&mut self.slots).into_iter().map(Some).collect();
        let mut old_outputs = std::mem::take(&mut self.outputs);
        let mut old_errors = std::mem::take(&mut self.errors);
        let mut stale = std::mem::take(&mut self.stale);
        let mut dormant = std::mem::take(&mut self.dormant);
        // What leaves an instance or a slot first, so an id that turns from one into the other
        // finds its outputs in `stale`.
        let next_slot_ids: std::collections::HashSet<&str> = next.slots.iter().map(|s| s.id.as_str()).collect();
        let next_inst_ids: std::collections::HashSet<&str> = next.instances.iter().map(|s| s.id.as_str()).collect();
        for o in &mut self.instances {
            if !next_inst_ids.contains(o.id.as_str())
                && let Some(out) = o.outputs.take()
            {
                stale.insert(o.id.clone(), out);
            }
        }
        for (j, old) in old_slots.iter().enumerate() {
            let old = old.as_ref().expect("not taken yet");
            if !next_slot_ids.contains(old.id.as_str())
                && let Some(out) = old_outputs[j].take()
            {
                stale.insert(old.id.clone(), out);
            }
        }
        drop((next_slot_ids, next_inst_ids));
        for (i, slot) in next.slots.iter_mut().enumerate() {
            let Some(&j) = self.index.get(&slot.id) else {
                next.outputs[i] = stale.remove(&slot.id);
                continue;
            };
            let mut old = old_slots[j].take().expect("one slot per id");
            if old.ty == slot.ty {
                slot.node = old.node.take();
            } else {
                if let Some(n) = old.node.take() {
                    dormant.insert((old.id.clone(), old.ty.clone()), n);
                }
                if let Some(n) = dormant.remove(&(slot.id.clone(), slot.ty.clone())) {
                    slot.node = Some(n);
                }
            }
            for (key, value) in slot.controls.iter_mut() {
                if let Some(was) = old.controls.get(key)
                    && was == value
                {
                    *value = was.clone();
                }
            }
            slot.edges = old.edges;
            next.outputs[i] = old_outputs[j].take();
            if next.runs[i] {
                next.errors[i] = old_errors[j].take();
            }
        }
        for old in old_slots.into_iter().flatten() {
            if let Some(mut n) = old.node {
                n.dispose();
            }
        }
        for inst in &mut next.instances {
            match self.instances.iter_mut().find(|o| o.id == inst.id) {
                Some(o) => {
                    inst.outputs = o.outputs.take();
                    inst.error = o.error.take();
                }
                None => inst.outputs = stale.remove(&inst.id),
            }
        }
        next.stale = stale;
        // The error events, overrides and shared state carry on. Removed nodes' current errors go;
        // the overrides' and shared state's gc runs only when an id went, as `updateGraph` runs the
        // lifecycles'. All keep the ids that run and the visible instances. A removed id's dormant
        // states go with it. Then nodes on a loop report.
        next.events = std::mem::take(&mut self.events);
        next.shared = std::mem::take(&mut self.shared);
        next.overrides = std::mem::take(&mut self.overrides);
        let valid: std::collections::HashSet<&str> =
            next.slots.iter().map(|s| s.id.as_str()).chain(next.instances.iter().map(|s| s.id.as_str())).collect();
        next.events.gc(|id| valid.contains(id));
        if self.index.keys().any(|id| !valid.contains(id.as_str())) {
            next.shared.gc(&|id| valid.contains(id));
            next.overrides.retain(|id, _| valid.contains(id.as_str()));
            dormant.retain(|(id, _), n| {
                let keep = valid.contains(id.as_str());
                if !keep {
                    n.dispose();
                }
                keep
            });
        }
        drop(valid);
        next.dormant = dormant;
        for i in 0..next.slots.len() {
            if !next.runs[i] {
                next.report_error(i, Some(ON_A_LOOP));
            }
        }
        std::mem::swap(&mut next.random, &mut self.random);
        std::mem::swap(&mut next.clock, &mut self.clock);
        next.start_ms = self.start_ms;
        next.last_frame_ms = self.last_frame_ms;
        next.frame_count = self.frame_count;
        *self = next;
        Ok(())
    }

    /// `stop()`: every node's state is disposed (fresh instances for the next run). Error badges
    /// stay: the runtime store's `stop()` keeps its node metrics, so a badge lasts until the node
    /// next runs (and a node on a loop, which never runs, keeps its badge).
    pub fn stop(&mut self) {
        for slot in &mut self.slots {
            if let Some(n) = slot.node.as_mut() {
                n.dispose();
            }
            slot.node = self.make.create(&slot.ty);
            slot.edges = EdgeState::default();
        }
        self.outputs.iter_mut().for_each(|o| *o = None);
        self.instances.iter_mut().for_each(|s| s.outputs = None);
        self.stale.clear();
        self.frame_count = 0.0;
        self.events.dispose_all();
        self.shared.dispose_all();
        self.dormant.values_mut().for_each(|n| n.dispose());
        self.dormant.clear();
    }

    /// One frame at clock reading `now_ms` (`executeFrame`): delta from the last frame, clamped;
    /// every node in run order.
    pub fn frame(&mut self, now_ms: f64) {
        let raw = if self.last_frame_ms > 0.0 { (now_ms - self.last_frame_ms) / 1000.0 } else { 1.0 / 60.0 };
        let delta = if raw > MAX_FRAME_DELTA { MAX_FRAME_DELTA } else { raw };
        self.last_frame_ms = now_ms;
        self.frame_count += 1.0;
        self.clock.frame(now_ms);
        let total = (now_ms - self.start_ms) / 1000.0;
        self.shared.begin_frame();
        for k in 0..self.order.len() {
            self.run_node(self.order[k], delta, total);
        }
        self.shared.end_frame();
        self.fold_subflow_instances();
    }

    /// `foldSubflowInstances`: each visible instance shows its output ports' values (the `value`
    /// of the Subflow Output behind each, unset ones left out) and the first error inside it; a
    /// Replicator, which shows its own outputs, takes only the first error inside its copies.
    fn fold_subflow_instances(&mut self) {
        let mut instances = std::mem::take(&mut self.instances);
        for s in &mut instances {
            let mut out = Outputs::new();
            for (port, n) in &s.ports {
                if let Some(v) = self.outputs[*n].as_ref().and_then(|o| o.get("value"))
                    && *v != Value::Undefined
                {
                    out.insert(port.clone(), v.clone());
                }
            }
            s.outputs = Some(out);
            s.error = self.first_inner_error(&s.members);
        }
        self.instances = instances;
        for k in 0..self.replicators.len() {
            let (slot, ref members) = self.replicators[k];
            self.errors[slot] = self.first_inner_error(members);
        }
    }

    /// `firstInnerError`: the first of `members` with an error, as `<node>: <error>`.
    fn first_inner_error(&self, members: &[usize]) -> Option<String> {
        members.iter().find_map(|&n| {
            let err = self.errors[n].as_deref().filter(|e| !e.is_empty())?;
            let Slot { label, ty, .. } = &self.slots[n];
            Some(format!("{}: {err}", if label.is_empty() { ty } else { label }))
        })
    }

    fn run_node(&mut self, i: usize, delta: f64, total: f64) {
        if self.slots[i].node.is_none() {
            return; // no executor: no outputs, as for a type the engine has none for
        }
        let inputs = self.read_inputs(i);
        let frame_count = self.frame_count;
        let Slot { node, controls, edges, id, def, .. } = &mut self.slots[i];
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
        let mut ctx = Ctx::new(&inputs, controls, edges)
            .with_random(self.random.as_mut())
            .with_clock(self.clock.as_mut())
            .with_node_id(id)
            .with_errors(&self.events)
            .with_shared(&mut self.shared);
        ctx.overrides = overrides;
        ctx.delta_time = delta;
        ctx.total_time = total;
        ctx.frame_count = frame_count;
        let result = node.as_mut().expect("checked above").run(&mut ctx);
        match result {
            Ok(out) => {
                // A soft error: a non-empty string `error` output, else a non-empty `_error`.
                let soft = match (out.get("error"), out.get("_error")) {
                    (Some(Value::Str(e)), _) if !e.is_empty() => Some(e.clone()),
                    (_, Some(Value::Str(e))) if !e.is_empty() => Some(e.clone()),
                    _ => None,
                };
                self.outputs[i] = Some(out);
                self.report_error(i, soft.as_deref());
                self.errors[i] = soft;
            }
            Err(e) => {
                // `err.message || 'error'` for the event; the node's last error keeps the message.
                self.report_error(i, Some(if e.0.is_empty() { "error" } else { &e.0 }));
                self.errors[i] = Some(e.0);
            }
        }
    }

    /// `readNodeInputs`: each wire's source output, coerced to the input's type; a `multiple`
    /// input collects every wire, flattening arrays.
    fn read_inputs(&self, i: usize) -> Map {
        let mut inputs = Map::new();
        for w in &self.wires_into[i] {
            if w.source_port.is_empty() || w.target_port.is_empty() {
                continue;
            }
            let Some(v) = self.outputs[w.source].as_ref().and_then(|o| o.get(&w.source_port)) else { continue };
            if *v == Value::Undefined {
                continue;
            }
            let port = w.port;
            let coerced = coerce_to_port_type(v, port.map(|p| p.ty.as_str()));
            if port.is_some_and(|p| p.multiple) {
                let items = match coerced {
                    Value::Array(a) => a,
                    other => vec![other].into(),
                };
                match inputs.get_mut(&w.target_port) {
                    Some(Value::Array(prev)) => std::sync::Arc::make_mut(prev).extend(items.iter().cloned()),
                    _ => {
                        inputs.insert(w.target_port.clone(), Value::Array(items));
                    }
                }
            } else {
                inputs.insert(w.target_port.clone(), coerced);
            }
        }
        inputs
    }

    fn slot(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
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
        match self.slot(id) {
            Some(i) => self.outputs[i].as_ref(),
            None => self.instances.iter().find(|s| s.id == id).and_then(|s| s.outputs.as_ref()),
        }
    }

    /// A node's error badge (the runtime store's `lastError`); for a visible subflow instance, the
    /// first error inside it.
    pub fn last_error(&self, id: &str) -> Option<&str> {
        match self.slot(id) {
            Some(i) => self.errors[i].as_deref(),
            None => self.instances.iter().find(|s| s.id == id).and_then(|s| s.error.as_deref()),
        }
    }

    /// Node ids in run order.
    pub fn run_order(&self) -> Vec<&str> {
        self.order.iter().map(|&i| self.slots[i].id.as_str()).collect()
    }

    /// Nodes that never run: on a wiring loop, or after one.
    pub fn on_a_loop(&self) -> Vec<&str> {
        self.slots.iter().zip(&self.runs).filter(|(_, r)| !**r).map(|(s, _)| s.id.as_str()).collect()
    }

    /// Node types in the flow with no native executor, in first-use order.
    pub fn missing_executors(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for s in &self.slots {
            if s.node.is_none() && !out.contains(&s.ty.as_str()) {
                out.push(&s.ty);
            }
        }
        out
    }

    /// Every node id with its type, in flow order.
    pub fn nodes(&self) -> impl Iterator<Item = (&str, &str)> {
        self.slots.iter().map(|s| (s.id.as_str(), s.ty.as_str()))
    }

    /// What the canvas shows: every node id that runs, then each visible subflow instance (which
    /// never runs itself, but has outputs and a badge through [`Engine::outputs`] and
    /// [`Engine::last_error`]).
    pub fn visible(&self) -> impl Iterator<Item = &str> {
        self.slots.iter().map(|s| s.id.as_str()).chain(self.instances.iter().map(|s| s.id.as_str()))
    }

    /// Every wire as (source node, target node), subflows expanded; and each visible subflow
    /// instance as fed by its Subflow Output nodes, since it shows their values.
    pub fn wires(&self) -> impl Iterator<Item = (&str, &str)> {
        let wires = self.wires_into.iter().enumerate().flat_map(move |(t, ws)| {
            ws.iter().map(move |w| (self.slots[w.source].id.as_str(), self.slots[t].id.as_str()))
        });
        let instances = self
            .instances
            .iter()
            .flat_map(move |s| s.ports.iter().map(move |&(_, n)| (self.slots[n].id.as_str(), s.id.as_str())));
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
            fn gc(&mut self, valid: &dyn Fn(&str) -> bool) {
                self.0.retain(|s| s.strip_prefix("run:").is_none_or(valid));
                self.0.push("gc".into());
            }
            fn dispose_all(&mut self) {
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
