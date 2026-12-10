//! The executor contract (RUST_REWORK_PLAN_2026-12.md §3.2): what a node gets each frame and what
//! it returns, mirroring `src/renderer/engine/context.ts`.
//!
//! State lives in the node value (`&mut self`), not in a module-level map keyed by node id as
//! `defineNodeState` does; one instance per node in the graph. Rising-edge state is per instance
//! too, in [`EdgeState`], shared by every input of that node as `engine/trigger.ts` keys it by
//! `(nodeId, key)`.

pub mod engine;
pub mod flow;

use latch_value::number::{number_to_string, parse_float};
use latch_value::{Map, UNDEFINED, Value, is_high};
use std::collections::HashMap;

/// A node's outputs, by port id, in insertion order (the executor's `Map`).
pub type Outputs = Map;

/// An executor threw. The message is informational: replays compare only that it failed.
#[derive(Debug, Clone, PartialEq)]
pub struct NodeError(pub String);

impl NodeError {
    pub fn new(msg: impl Into<String>) -> Self {
        NodeError(msg.into())
    }
}

/// One node's executor and state.
pub trait Node {
    /// One frame (or one event): the TypeScript executor's body.
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError>;
    /// `defineNodeState`'s dispose: runs on Stop and on delete.
    fn dispose(&mut self) {}
}

/// "Was high last time", per input key (`engine/trigger.ts` `risingEdge`).
#[derive(Debug, Default, Clone)]
pub struct EdgeState {
    high: HashMap<String, bool>,
}

/// What an executor gets: `ExecutionContext` in `engine/context.ts`.
pub struct Ctx<'a> {
    pub inputs: &'a Map,
    pub controls: &'a Map,
    /// Runtime overrides (scene morphs, MIDI CC). They outrank a wired input.
    pub overrides: Option<&'a Map>,
    pub delta_time: f64,
    pub total_time: f64,
    pub frame_count: f64,
    edges: &'a mut EdgeState,
}

impl<'a> Ctx<'a> {
    pub fn new(inputs: &'a Map, controls: &'a Map, edges: &'a mut EdgeState) -> Self {
        Ctx { inputs, controls, overrides: None, delta_time: 1.0 / 60.0, total_time: 0.0, frame_count: 0.0, edges }
    }

    /// `input ?? control` for `id`, with an override first: what the typed accessors read.
    pub fn read(&self, id: &str) -> &'a Value {
        if let Some(v) = self.overrides.and_then(|o| o.get(id)) {
            return v;
        }
        match self.inputs.get(id) {
            Some(v) if !v.is_nullish() => v,
            _ => self.controls.get(id).unwrap_or(&UNDEFINED),
        }
    }

    /// `ctx.inputs.get(id)`.
    pub fn input(&self, id: &str) -> &'a Value {
        self.inputs.get(id).unwrap_or(&UNDEFINED)
    }

    /// `ctx.controls.get(id)`.
    pub fn control(&self, id: &str) -> &'a Value {
        self.controls.get(id).unwrap_or(&UNDEFINED)
    }

    /// `(ctx.controls.get(id) as T) ?? fallback`: the raw control, which may be any type. The
    /// TypeScript cast checks nothing, so arithmetic on it is JavaScript's.
    pub fn control_or(&self, id: &str, fallback: Value) -> Value {
        match self.controls.get(id) {
            Some(v) if !v.is_nullish() => v.clone(),
            _ => fallback,
        }
    }

    /// `ctx.num`: a number, a boolean as 0/1, a string through `parseFloat`; anything not finite
    /// gives `fallback`.
    pub fn num(&self, id: &str, fallback: f64) -> f64 {
        let n = match self.read(id) {
            Value::Num(n) => *n,
            Value::Bool(b) => f64::from(u8::from(*b)),
            Value::Str(s) => parse_float(s),
            _ => f64::NAN,
        };
        if n.is_finite() { n } else { fallback }
    }

    /// `ctx.bool`: strings count only as `'true'` or `'1'`.
    pub fn bool(&self, id: &str, fallback: bool) -> bool {
        match self.read(id) {
            Value::Undefined | Value::Null => fallback,
            Value::Bool(b) => *b,
            Value::Num(n) => *n != 0.0,
            Value::Str(s) => s == "true" || s == "1",
            other => other.truthy(),
        }
    }

    /// `ctx.str`: strings, and numbers and booleans as `String(v)`; anything else is `fallback`.
    pub fn str(&self, id: &str, fallback: &str) -> String {
        match self.read(id) {
            Value::Str(s) => s.clone(),
            Value::Num(n) => number_to_string(*n),
            Value::Bool(b) => b.to_string(),
            _ => fallback.to_owned(),
        }
    }

    /// `ctx.level`: whether the input or control is high now.
    pub fn level(&self, id: &str) -> bool {
        is_high(self.read(id))
    }

    /// `ctx.trig`: the rising edge of the input or control. (Node button presses come with the
    /// engine core, N1.)
    pub fn trig(&mut self, id: &str) -> bool {
        let v = self.read(id);
        self.rising_edge(id, v)
    }

    /// `risingEdge(nodeId, key, value)`: true only on a low → high change for `key`.
    pub fn rising_edge(&mut self, key: &str, value: &Value) -> bool {
        let high = is_high(value);
        let was = self.edges.high.insert(key.to_owned(), high).unwrap_or(false);
        high && !was
    }
}

/// Build an [`Outputs`] map from `(port, value)` pairs, in order.
pub fn outputs<const N: usize>(pairs: [(&str, Value); N]) -> Outputs {
    pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}
