//! Runs a flow frame by frame. Mirrors `engine/ExecutionEngine.ts` (`executeFrame`,
//! `executeNode`), `engine/graphIndex.ts` (the run order and how inputs are read from wires) and
//! `engine/context.ts` `coerceToPortType`. Subflows, deferred async nodes, overrides and the
//! `_controlUpdates`-style special outputs come later in N1; no ported node uses them yet.

use crate::errors::ErrorEvents;
use crate::flow::Flow;
use crate::{Clock, Ctx, EdgeState, Node, Outputs, RandomSource, Rng, SystemClock};
use latch_defs::NodeDef;
use latch_value::number::{js_trim, number_to_string};
use latch_value::{Map, Value};
use std::collections::VecDeque;

/// Largest delta (seconds) one frame may report (`MAX_FRAME_DELTA`): a stall doesn't jump time-
/// based nodes forward by seconds.
pub const MAX_FRAME_DELTA: f64 = 0.25;

/// Makes the native executor for a node type, or `None` if it has none.
pub type Factory = fn(&str) -> Option<Box<dyn Node>>;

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
}

pub struct Engine {
    slots: Vec<Slot>,
    /// Indices into `slots`, in run order. Nodes on a wiring loop, and after one, are left out.
    order: Vec<usize>,
    /// For each node, the wires into it, in the flow's edge order (the last wire wins).
    wires_into: Vec<Vec<Wire>>,
    /// Each node's last outputs. A node that throws keeps its previous ones.
    outputs: Vec<Option<Outputs>>,
    errors: Vec<Option<String>>,
    make: Factory,
    start_ms: f64,
    last_frame_ms: f64,
    frame_count: f64,
    /// Every node's `Math.random()`, drawn in run order.
    random: Box<dyn RandomSource>,
    /// Every node's `Date.now()` and `performance.now()`.
    clock: Box<dyn Clock>,
    /// `errorEvents.ts`.
    events: ErrorEvents,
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

/// The controls `executeNode` builds: every definition default, then the saved values, except
/// unset ones and a number or slider saved blank (`isBlankNumber`), which run on the default.
fn assemble_controls(def: Option<&NodeDef>, saved: &Map) -> Map {
    let mut controls = def.map(NodeDef::default_controls).unwrap_or_default();
    for (key, value) in saved {
        let blank_number = matches!(value, Value::Str(s) if js_trim(s).is_empty())
            && def.and_then(|d| d.control(key)).is_some_and(|c| c.ty == "number" || c.ty == "slider");
        if *value != Value::Undefined && !blank_number {
            controls.insert(key.clone(), value.clone());
        }
    }
    controls
}

impl Engine {
    /// Build the engine for a flow. Fails for a node saved at an older data version than its
    /// definition's: the TypeScript side migrates it on load, and migrations aren't native yet.
    pub fn new(flow: &Flow, make: Factory) -> Result<Engine, String> {
        let mut slots = Vec::with_capacity(flow.nodes.len());
        for n in &flow.nodes {
            let def = latch_defs::get(&n.ty);
            let mut saved = n.controls.clone();
            if let Some(d) = def {
                if n.version < d.data_version {
                    return Err(format!(
                        "node {} ({}) was saved at data version {}, current is {}: it needs a migration the native core doesn't have yet",
                        n.id, n.ty, n.version, d.data_version
                    ));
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
                node: make(&n.ty),
                edges: EdgeState::default(),
            });
        }
        let index = |id: &str| slots.iter().position(|s| s.id == id).expect("edges are checked against nodes");

        let mut wires_into: Vec<Vec<Wire>> = (0..slots.len()).map(|_| Vec::new()).collect();
        // Kahn's algorithm, as graphIndex.ts runs it: in-degrees, then a queue seeded in node order.
        let mut in_degree = vec![0usize; slots.len()];
        let mut adjacency: Vec<Vec<usize>> = (0..slots.len()).map(|_| Vec::new()).collect();
        for e in &flow.edges {
            let (s, t) = (index(&e.source), index(&e.target));
            wires_into[t].push(Wire {
                source: s,
                source_port: e.source_port.clone(),
                target_port: e.target_port.clone(),
            });
            // A wire into a feedback input is read from the previous frame: no ordering constraint.
            let feedback = slots[t].def.and_then(|d| d.input(&e.target_port)).is_some_and(|p| p.feedback);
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

        let count = slots.len();
        let mut engine = Engine {
            slots,
            order,
            wires_into,
            outputs: vec![None; count],
            errors: vec![None; count],
            make,
            start_ms: 0.0,
            last_frame_ms: 0.0,
            frame_count: 0.0,
            random: Box::new(Rng::new(0)),
            clock: Box::new(SystemClock::default()),
            events: ErrorEvents::new(),
        };
        // A node on a wiring loop, or after one, never runs: say so as its error.
        for i in 0..engine.slots.len() {
            if !engine.order.contains(&i) {
                engine.report_error(i, Some(ON_A_LOOP));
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
    }

    /// `stop()`: every node's state is disposed (fresh instances for the next run).
    pub fn stop(&mut self) {
        for slot in &mut self.slots {
            if let Some(n) = slot.node.as_mut() {
                n.dispose();
            }
            slot.node = (self.make)(&slot.ty);
            slot.edges = EdgeState::default();
        }
        self.outputs.iter_mut().for_each(|o| *o = None);
        self.errors.iter_mut().for_each(|e| *e = None);
        self.frame_count = 0.0;
        self.events.dispose_all();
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
        for k in 0..self.order.len() {
            self.run_node(self.order[k], delta, total);
        }
    }

    fn run_node(&mut self, i: usize, delta: f64, total: f64) {
        if self.slots[i].node.is_none() {
            return; // no executor: no outputs, as for a type the engine has none for
        }
        let inputs = self.read_inputs(i);
        let frame_count = self.frame_count;
        let Slot { node, controls, edges, id, .. } = &mut self.slots[i];
        let mut ctx = Ctx::new(&inputs, controls, edges)
            .with_random(self.random.as_mut())
            .with_clock(self.clock.as_mut())
            .with_node_id(id)
            .with_errors(&self.events);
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
                self.errors[i] = None;
                self.report_error(i, soft.as_deref());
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
        let def = self.slots[i].def;
        for w in &self.wires_into[i] {
            if w.source_port.is_empty() || w.target_port.is_empty() {
                continue;
            }
            let Some(v) = self.outputs[w.source].as_ref().and_then(|o| o.get(&w.source_port)) else { continue };
            if *v == Value::Undefined {
                continue;
            }
            let port = def.and_then(|d| d.input(&w.target_port));
            let coerced = coerce_to_port_type(v, port.map(|p| p.ty.as_str()));
            if port.is_some_and(|p| p.multiple) {
                let items = match coerced {
                    Value::Array(a) => a,
                    other => vec![other],
                };
                match inputs.get_mut(&w.target_port) {
                    Some(Value::Array(prev)) => prev.extend(items),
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
        self.slots.iter().position(|s| s.id == id)
    }

    /// A node's last outputs (`getNodeOutputs`).
    pub fn outputs(&self, id: &str) -> Option<&Outputs> {
        self.slot(id).and_then(|i| self.outputs[i].as_ref())
    }

    /// The message of the error a node threw on its last run, if it threw.
    pub fn last_error(&self, id: &str) -> Option<&str> {
        self.slot(id).and_then(|i| self.errors[i].as_deref())
    }

    /// Node ids in run order.
    pub fn run_order(&self) -> Vec<&str> {
        self.order.iter().map(|&i| self.slots[i].id.as_str()).collect()
    }

    /// Nodes that never run: on a wiring loop, or after one.
    pub fn on_a_loop(&self) -> Vec<&str> {
        self.slots.iter().enumerate().filter(|(i, _)| !self.order.contains(i)).map(|(_, s)| s.id.as_str()).collect()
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
}
