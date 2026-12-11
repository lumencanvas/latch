//! The executor contract (RUST_REWORK_PLAN_2026-12.md §3.2): what a node gets each frame and what
//! it returns, mirroring `src/renderer/engine/context.ts`.
//!
//! State lives in the node value (`&mut self`), not in a module-level map keyed by node id as
//! `defineNodeState` does; one instance per node in the graph. Rising-edge state is per instance
//! too, in [`EdgeState`], shared by every input of that node as `engine/trigger.ts` keys it by
//! `(nodeId, key)`.

pub mod engine;
pub mod errors;
mod expand;
pub mod flow;
mod graph;
pub mod registry;
pub mod shared;
pub mod trigger;

pub use trigger::{EdgeState, is_high};

use latch_value::number::{number_to_string, parse_float};
use latch_value::{Map, UNDEFINED, Value};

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
pub trait Node: Send {
    /// One frame (or one event): the TypeScript executor's body.
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError>;
    /// `defineNodeState`'s dispose: runs on Stop and on delete.
    fn dispose(&mut self) {}
}

/// Where an executor's `Math.random()` comes from: the engine's generator when running, a
/// vector's recorded draws when replaying.
pub trait RandomSource: Send {
    /// A number in [0, 1).
    fn next_f64(&mut self) -> f64;
}

/// Where an executor's clock readings come from: the engine's clock when running, a vector's
/// recorded readings when replaying.
pub trait Clock: Send {
    /// The engine is about to run the frame at `now_ms` (its `performance.now()` reading).
    fn frame(&mut self, _now_ms: f64) {}
    /// `Date.now()`: whole milliseconds since 1970.
    fn date_now(&mut self) -> f64;
    /// `performance.now()`: milliseconds on the engine's frame clock.
    fn performance_now(&mut self) -> f64;
}

/// The engine's clock. `Date.now()` is the wall clock. `performance.now()` is the reading the
/// frame was run at, so a simulated run (the CLI's) reads the same time its frames carry.
#[derive(Default)]
pub struct SystemClock {
    frame_ms: f64,
}

impl Clock for SystemClock {
    fn frame(&mut self, now_ms: f64) {
        self.frame_ms = now_ms;
    }
    fn date_now(&mut self) -> f64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
    }
    fn performance_now(&mut self) -> f64 {
        self.frame_ms
    }
}

/// The engine's generator: xoshiro256** seeded through SplitMix64, 53 bits per draw (V8's
/// `Math.random` takes its 53 bits the same way, from xorshift128+).
#[derive(Debug, Clone)]
pub struct Rng([u64; 4]);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        let mut x = seed;
        let mut next = || {
            x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = x;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        };
        Rng([next(), next(), next(), next()])
    }
}

impl RandomSource for Rng {
    fn next_f64(&mut self) -> f64 {
        let s = &mut self.0;
        let out = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);
        (out >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}

/// What a runner gives every node it runs, besides the node's own inputs, controls and state:
/// the frame's timing and the sources of everything outside the node. The engine and the
/// recorded-case replay both build each context from one (see [`Ctx::running`]), so a field added
/// here must be given by both.
pub struct Env<'a> {
    /// Seconds since the last frame, clamped (`deltaTime`).
    pub delta_time: f64,
    /// Seconds since Play (`totalTime`).
    pub total_time: f64,
    pub frame_count: f64,
    /// `Math.random()`.
    pub random: &'a mut dyn RandomSource,
    /// `Date.now()` and `performance.now()`.
    pub clock: &'a mut dyn Clock,
    /// `errorEvents.ts`, for nodes that read it (Catch Errors).
    pub errors: &'a errors::ErrorEvents,
    /// What nodes share (the message bus).
    pub shared: &'a mut shared::SharedState,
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
    random: Option<&'a mut dyn RandomSource>,
    clock: Option<&'a mut dyn Clock>,
    /// The running node's id (`ctx.nodeId`).
    pub node_id: &'a str,
    errors: Option<&'a errors::ErrorEvents>,
    /// The engine's shared state, else this context's own (a node run alone shares with no one).
    shared: Option<&'a mut shared::SharedState>,
    own_shared: shared::SharedState,
}

static NO_ERRORS: errors::ErrorEvents = errors::ErrorEvents::new();

impl<'a> Ctx<'a> {
    /// The context a runner gives node `node_id` this frame: its inputs, its controls (overrides
    /// already laid on top) and the overrides themselves, its trigger edges, and the runner's
    /// [`Env`].
    pub fn running(
        node_id: &'a str,
        inputs: &'a Map,
        controls: &'a Map,
        overrides: Option<&'a Map>,
        edges: &'a mut EdgeState,
        env: Env<'a>,
    ) -> Self {
        let Env { delta_time, total_time, frame_count, random, clock, errors, shared } = env;
        Ctx {
            inputs,
            controls,
            overrides,
            delta_time,
            total_time,
            frame_count,
            edges,
            random: Some(random),
            clock: Some(clock),
            node_id,
            errors: Some(errors),
            shared: Some(shared),
            own_shared: shared::SharedState::new(),
        }
    }

    /// A context outside any runner, for a test: no clock (reading one panics), no random source,
    /// no error events, its own shared state, the first frame's timing.
    pub fn new(inputs: &'a Map, controls: &'a Map, edges: &'a mut EdgeState) -> Self {
        Ctx {
            inputs,
            controls,
            overrides: None,
            delta_time: 1.0 / 60.0,
            total_time: 0.0,
            frame_count: 0.0,
            edges,
            random: None,
            clock: None,
            node_id: "",
            errors: None,
            shared: None,
            own_shared: shared::SharedState::new(),
        }
    }

    /// `errorEvents.ts` as this node sees it: none, unless the runner gave them.
    pub fn errors(&self) -> &errors::ErrorEvents {
        self.errors.unwrap_or(&NO_ERRORS)
    }

    /// The shared `T` (a module-level singleton in TypeScript), made on first use.
    pub fn shared<T: shared::Shared + Default>(&mut self) -> &mut T {
        match self.shared.as_deref_mut() {
            Some(s) => s.get::<T>(),
            None => self.own_shared.get::<T>(),
        }
    }

    fn clock(&mut self) -> &mut dyn Clock {
        self.clock.as_deref_mut().expect("Ctx has no clock (Ctx::with_clock)")
    }

    /// `Date.now()`.
    ///
    /// # Panics
    /// When the context was built without a clock: whoever runs a node that reads one must give
    /// it one (the engine always does).
    pub fn date_now(&mut self) -> f64 {
        self.clock().date_now()
    }

    /// `performance.now()`.
    ///
    /// # Panics
    /// As [`Ctx::date_now`].
    pub fn performance_now(&mut self) -> f64 {
        self.clock().performance_now()
    }

    /// `Math.random()`.
    ///
    /// # Panics
    /// When the context was built without a source: whoever runs a node that draws must give it
    /// one (the engine always does).
    pub fn random(&mut self) -> f64 {
        self.random.as_deref_mut().expect("Ctx has no random source (Ctx::with_random)").next_f64()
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
        self.edges.rising(key, value)
    }
}

/// Build an [`Outputs`] map from `(port, value)` pairs, in order.
pub fn outputs<const N: usize>(pairs: [(&str, Value); N]) -> Outputs {
    pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}
