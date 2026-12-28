//! The executor contract (RUST_REWORK_PLAN_2026-12.md §3.2): what a node gets each frame and what
//! it returns, mirroring `src/renderer/engine/context.ts`.
//!
//! State lives in the node value (`&mut self`), not in a module-level map keyed by node id as
//! `defineNodeState` does; one instance per node in the graph. Rising-edge state is per instance
//! too, in [`EdgeState`], shared by every input of that node as `engine/trigger.ts` keys it by
//! `(nodeId, key)`.

pub mod canvas;
pub mod clock;
pub mod colors;
pub mod devices;
pub mod engine;
pub mod errors;
mod expand;
pub mod flow;
pub mod gfx;
mod graph;
pub mod host;
pub mod inbox;
pub mod input;
pub mod model_file;
pub mod net;
pub mod path2d;
pub mod random;
pub mod registry;
pub mod scenes;
pub mod shared;
mod store;
pub mod subflow_default;
mod subflow_sync;
pub mod three;
pub mod time_zone;
pub mod trigger;
pub mod trust;
pub mod wav;
pub mod window_host;

pub use clock::{Clock, SystemClock};
pub use random::{RandomSource, Rng};
pub use time_zone::TimeZone;
pub use trigger::{EdgeState, is_high};

use latch_value::number::{js_trim, number_to_string, parse_float};
use latch_value::{Map, UNDEFINED, Value};

/// A node's outputs, by port id, in insertion order (the executor's `Map`).
pub type Outputs = Map;

/// An executor threw, with the message its error badge shows (the replays compare it).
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
    /// `defineNodeState`'s dispose: runs on Stop and on delete. What the node holds through the
    /// host (listeners, subscriptions) it lets go of through `net`.
    fn dispose(&mut self, _net: &mut dyn net::Net) {}
    /// What the app's promises finish for the node after the frame: a worklet node made once its
    /// module has loaded (an audio tap, a Looper, Audio Code). Runners call it after the frame's
    /// last node, on every node in run order; a single node's runner, right after its run (as the
    /// stories settle it).
    fn after_frame(&mut self, _net: &mut dyn net::Net) {}
    /// Between frames, on a live host: what the node set going goes on as its answers come (a
    /// printer's next packet), not a frame later each. `now_ms` is on the clock nodes see as total
    /// time. Replays don't call it: what happened between frames is played at the next one.
    fn between_frames(&mut self, _net: &mut dyn net::Net, _now_ms: f64) {}
    /// The overrides the node's dispose clears (`clearOverride(node, control)`: Scene Morph letting
    /// go of the controls it moves), by node and control. The engine takes them right after
    /// [`Node::dispose`].
    fn release_overrides(&mut self) -> Vec<(String, String)> {
        Vec::new()
    }
    /// The host runs this node itself (the browser app's TypeScript executors): the engine hands
    /// its call out instead of running it ([`engine::Engine::resume`]) and takes back what it gave
    /// ([`engine::Engine::give`]).
    fn foreign(&self) -> bool {
        false
    }
}

/// A node the host runs (see [`Node::foreign`]): a registry gives one for each type the host keeps.
pub struct Foreign;

impl Node for Foreign {
    fn run(&mut self, _ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(Outputs::new())
    }
    fn foreign(&self) -> bool {
        true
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
    /// The host's connections ([`net::NoNet`] for none).
    pub net: &'a mut dyn net::Net,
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
    net: Option<&'a mut dyn net::Net>,
    /// The running flow's scenes, as the runner gives them ([`scenes::SceneView::NONE`] if not).
    scenes: scenes::SceneView<'a>,
    /// Where the node is kept, as the runner gives it: see [`Ctx::at`].
    place: Option<(&'a str, &'a str)>,
    /// What the node asked of the engine this frame, for the runner to apply as it returns.
    requests: Vec<Request>,
    /// Its output ports with a wire (`ctx.connectedOutputs`): see [`Ctx::wired`].
    wired: &'a [String],
}

/// What a node asks of the engine besides its outputs: of runtime overrides
/// (`engine/overrides.ts`, `handleDrag.ts`) and of the flow's node data (`updateNodeData`). The
/// runner applies them, in order, as the node returns.
#[derive(Debug, Clone, PartialEq)]
pub enum Request {
    /// `setOverride(node, control, value)`.
    SetOverride { node: String, control: String, value: Value },
    /// `clearOverride(node, control)`.
    ClearOverride { node: String, control: String },
    /// `commitControls(ctx.nodeId, ids)`: after the frame, each id's override written into the
    /// node's data and dropped (the app's bindings store, one undo step there).
    Commit(Vec<String>),
    /// `updateNodeData(node, data)` on the flow's node `node` (a node of the flow itself, not one
    /// inside a subflow), as the store applies it (`applyNodeData`).
    WriteData { node: String, data: Map },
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
        let Env { delta_time, total_time, frame_count, random, clock, errors, shared, net } = env;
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
            net: Some(net),
            scenes: scenes::SceneView::NONE,
            place: None,
            requests: Vec::new(),
            wired: &[],
        }
    }

    /// A context outside any runner, for a test: no clock (reading one panics), no random source,
    /// no error events, no connections, its own shared state, the first frame's timing.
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
            net: None,
            scenes: scenes::SceneView::NONE,
            place: None,
            requests: Vec::new(),
            wired: &[],
        }
    }

    /// This context with the running flow's scenes (the engine's flow; a node run alone has none).
    pub fn with_scenes(mut self, scenes: scenes::SceneView<'a>) -> Self {
        self.scenes = scenes;
        self
    }

    /// The running flow's scenes (`services/scenes`).
    pub fn scenes(&self) -> scenes::SceneView<'a> {
        self.scenes
    }

    /// This context with where the node is kept (`placeOfNode`, services/flowOfNode.ts): the id
    /// of the flow holding it and its id there. For a node inside a subflow instance that is the
    /// subflow and the node's id in it, shared by every instance.
    pub fn at(mut self, place: Option<(&'a str, &'a str)>) -> Self {
        self.place = place;
        self
    }

    /// The node's output ports that have a wire, as the runner gives them (none, by default: a
    /// context built outside the engine reads as nothing wired, as the TypeScript's does).
    pub fn wired(mut self, ports: &'a [String]) -> Self {
        self.wired = ports;
        self
    }

    /// `ctx.connectedOutputs?.has(port)`.
    pub fn output_wired(&self, port: &str) -> bool {
        self.wired.iter().any(|p| p == port)
    }

    /// `ctx.connectedOutputs`: every output port with a wire.
    pub fn wired_outputs(&self) -> &'a [String] {
        self.wired
    }

    /// `flowOfNode(ctx.nodeId)`: the id of the flow holding the node; `None` where none is known
    /// (a node run alone), as while the app's flows store isn't reached.
    pub fn flow_of_node(&self) -> Option<&'a str> {
        self.place.map(|(flow, _)| flow)
    }

    /// `placeOfNode(ctx.nodeId)`: the flow's id and the node's id there. What a resource kept
    /// beyond Stop (a device the node chose) is kept under (`resourceKey`). The app keys by a
    /// token it makes for each flow object, so a flow deleted and imported again starts with
    /// nothing; an engine holds one flow object per id, so its id does.
    pub fn place(&self) -> Option<(&'a str, &'a str)> {
        self.place
    }

    /// `setOverride(ctx.nodeId, control, value)`: applied as the node returns (its reads this
    /// frame were already made).
    pub fn set_override(&mut self, control: &str, value: Value) {
        let node = self.node_id.to_owned();
        self.set_override_on(&node, control, value);
    }

    /// `clearOverride(ctx.nodeId, control)`.
    pub fn clear_override(&mut self, control: &str) {
        let node = self.node_id.to_owned();
        self.clear_override_on(&node, control);
    }

    /// `setOverride(node, control, value)` on any node.
    pub fn set_override_on(&mut self, node: &str, control: &str, value: Value) {
        self.requests.push(Request::SetOverride { node: node.to_owned(), control: control.to_owned(), value });
    }

    /// `clearOverride(node, control)` on any node.
    pub fn clear_override_on(&mut self, node: &str, control: &str) {
        self.requests.push(Request::ClearOverride { node: node.to_owned(), control: control.to_owned() });
    }

    /// `commitControls(ctx.nodeId, ids)`.
    pub fn commit_controls(&mut self, ids: &[String]) {
        self.requests.push(Request::Commit(ids.to_vec()));
    }

    /// `updateNodeData(node, data)`: a write to the flow's node `node`, applied as this node
    /// returns. The written node sees it from its next run (later this frame, if it runs later).
    pub fn write_data(&mut self, node: &str, data: Map) {
        self.requests.push(Request::WriteData { node: node.to_owned(), data });
    }

    /// What the node asked of the engine this frame, in order.
    pub fn take_requests(&mut self) -> Vec<Request> {
        std::mem::take(&mut self.requests)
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

    /// The shared `T`, the host's connections and the clock at once: for shared state that talks
    /// to the network itself (CLASP's connection pool). The connections are `None` outside a
    /// runner, the clock without one.
    pub fn shared_net<T: shared::Shared + Default>(
        &mut self,
    ) -> (&mut T, Option<&mut dyn net::Net>, Option<&mut dyn Clock>) {
        let Ctx { net, clock, shared, own_shared, .. } = self;
        let s = match shared.as_deref_mut() {
            Some(s) => s.get::<T>(),
            None => own_shared.get::<T>(),
        };
        (s, net.as_deref_mut().map(|n| n as &mut dyn net::Net), clock.as_deref_mut().map(|c| c as &mut dyn Clock))
    }

    /// `ctx.connection({ protocol })`: the connection the node's `connectionId` names
    /// (`input ?? control`, an override first), if the host has it and it speaks `protocol`.
    /// One that isn't connected is dialled, at most every two seconds ([`net::DialThrottle`]).
    pub fn connection(&mut self, protocol: Option<&str>) -> Option<&mut dyn net::Connection> {
        self.connection_from("connectionId", protocol)
    }

    /// The host's connections themselves, for what a node holds onto across frames (its
    /// listeners and publishes). `None` outside a runner.
    pub fn net(&mut self) -> Option<&mut dyn net::Net> {
        self.net.as_deref_mut().map(|n| n as &mut dyn net::Net)
    }

    /// [`Ctx::connection`] with the id in another control (`controlId`).
    ///
    /// # Panics
    /// When the connection isn't connected and the context has no clock to time a dial by.
    pub fn connection_from(&mut self, control_id: &str, protocol: Option<&str>) -> Option<&mut dyn net::Connection> {
        // `(read(id) as string) || ''`, then a lookup in a map keyed by string: anything but a
        // non-empty string finds nothing.
        let id = match self.read(control_id) {
            Value::Str(s) if !s.is_empty() => s.as_str(),
            _ => return None,
        };
        let Ctx { net, clock, shared, own_shared, .. } = self;
        let conn = net.as_deref_mut()?.connection(id)?;
        if protocol.is_some_and(|p| conn.protocol() != p) {
            return None;
        }
        let throttle = match shared.as_deref_mut() {
            Some(s) => s.get::<net::DialThrottle>(),
            None => own_shared.get::<net::DialThrottle>(),
        };
        throttle.visit(id, conn, || {
            clock.as_deref_mut().expect("Ctx has no clock (a runner gives one through Env)").date_now()
        });
        Some(conn)
    }

    fn clock(&mut self) -> &mut dyn Clock {
        self.clock.as_deref_mut().expect("Ctx has no clock (a runner gives one through Env)")
    }

    /// `Date.now()`.
    ///
    /// # Panics
    /// When the context was built without a clock: whoever runs a node that reads one must give
    /// it one (the engine always does).
    pub fn date_now(&mut self) -> f64 {
        self.clock().date_now()
    }

    /// The time `new Date()` and `Date()` take ([`Clock::new_date`]).
    ///
    /// # Panics
    /// As [`Ctx::date_now`].
    pub fn new_date(&mut self) -> f64 {
        self.clock().new_date()
    }

    /// The zone `Date`'s local time is in, for [`latch_value::date`]: `local_fields(t, zone)` is
    /// `getHours()` and the rest, `new_local(…, zone)` is `new Date(y, m, d, …)`.
    ///
    /// # Panics
    /// As [`Ctx::date_now`].
    pub fn time_zone(&self) -> &TimeZone {
        self.clock.as_deref().expect("Ctx has no clock (a runner gives one through Env)").time_zone()
    }

    /// The default locale ([`Clock::locale`]).
    pub fn locale(&self) -> &str {
        self.clock.as_deref().expect("Ctx has no clock (a runner gives one through Env)").locale()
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
        self.random.as_deref_mut().expect("Ctx has no random source (a runner gives one through Env)").next_f64()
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

    /// `wiredOrTyped(ctx, id, fallback)` (engine/wiredOrTyped.ts): the text wired or typed,
    /// trimmed. A wired empty string falls back to the typed control instead of hiding it.
    pub fn wired_or_typed(&self, id: &str, fallback: &str) -> String {
        let wired = self.str(id, "");
        let wired = js_trim(&wired);
        if !wired.is_empty() {
            return wired.to_owned();
        }
        match self.control(id) {
            Value::Str(t) if !js_trim(t).is_empty() => js_trim(t).to_owned(),
            _ => fallback.to_owned(),
        }
    }

    /// `ctx.level`: whether the input or control is high now.
    pub fn level(&self, id: &str) -> bool {
        is_high(self.read(id))
    }

    /// `ctx.trig`: the rising edge of the input or control, or a press of the node's button of
    /// the same name. Both are read every frame, so the edge stays current while a button is used.
    pub fn trig(&mut self, id: &str) -> bool {
        let v = self.read(id);
        let edge = self.rising_edge(id, v);
        self.edges.take_press(id) || edge
    }

    /// `takePress(nodeId, id)`: whether the node's button `id` was pressed since the last take.
    pub fn take_press(&mut self, id: &str) -> bool {
        self.edges.take_press(id)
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
