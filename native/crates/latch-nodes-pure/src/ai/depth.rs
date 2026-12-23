//! `depth-estimation` (registry/ai/depth-estimation/node.ts): a depth map of the picture on its
//! input, from the host's AI service ([`Net::ai_estimate_depth`]: Depth Anything in the app).
//!
//! The node never loads its model: one that isn't loaded is asked for ([`Net::ai_model_need`]),
//! as the app asks the person. Once it is, the node reads its source back when due (the Frame
//! Interval, or its Trigger) and no sooner than twice the last estimate's time
//! ([`LiveCadence`]), and the answer lands between frames. Each new answer becomes the node's
//! texture, grey or a jet heatmap, drawn on a canvas of the map's size.
//!
//! What a node last got is the AI module's (`nodeCache`, `pendingOperations`), cleared on Stop;
//! its canvas and texture are `depthEstimateState`. An answer that lands after Stop and before
//! Play is dropped (`disposedNodes`), but its time is kept, as the app keeps it.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use latch_core::canvas::{CanvasId, Op};
use latch_core::clock::Clock;
use latch_core::gfx::{Gfx, drawable};
use latch_core::net::{AiModel, DepthMap, Net, Ticket, video_number};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_round, to_js_string, to_number};
use latch_value::{Map, Value, strict_eq};

pub const NODES: &[Ported] = &[Ported::new::<DepthEstimation>("depth-estimation")];

const TASK: &str = "depth-estimation";
/// `getDefaultModel('depth-estimation')` with none picked: the catalog's default.
pub const DEFAULT_MODEL: &str = "onnx-community/depth-anything-v2-small";
const UNSUPPORTED: &str = "Unsupported source. Connect a texture or video feed.";
const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";
/// The overlays' scratch canvas (`getScratchCanvas`), a module's.
const SCRATCH: &str = "ai:scratch";

/// `hasTriggerValue`: anything but undefined, null, false, 0 and ''.
pub fn has_trigger_value(v: &Value) -> bool {
    !matches!(v, Value::Undefined | Value::Null | Value::Bool(false))
        && !matches!(v, Value::Num(n) if *n == 0.0)
        && !matches!(v, Value::Str(s) if s.is_empty())
}

/// `MIN_LIVE_GAP_FACTOR`, `SLOW_FPS`.
const MIN_LIVE_GAP_FACTOR: f64 = 2.0;
const SLOW_FPS: f64 = 24.0;

/// What `nodeCache` holds for a live AI node: `triggerFired`'s `:_trigPrev` and `:_trigQueued`,
/// `liveRunDue`'s `:liveDt`, `:liveLastAt` and `:liveLatency`, and Depth's own.
pub struct LiveCadence {
    trig_prev: Value,
    trig_queued: bool,
    live_dt: Option<f64>,
    live_last_at: Option<f64>,
    live_latency: Option<f64>,
}

impl Default for LiveCadence {
    fn default() -> Self {
        LiveCadence {
            trig_prev: Value::Undefined,
            trig_queued: false,
            live_dt: None,
            live_last_at: None,
            live_latency: None,
        }
    }
}

impl LiveCadence {
    /// `triggerFired(nodeId, trigger)`: a rise or a new value while high fires, held unchanged
    /// fires once; a fire while `busy` waits for the first idle frame.
    pub fn trigger_fired(&mut self, trigger: &Value, busy: bool) -> bool {
        let prev = std::mem::replace(&mut self.trig_prev, trigger.clone());
        let fired = has_trigger_value(trigger) && (!has_trigger_value(&prev) || !strict_eq(&prev, trigger));
        if fired && busy {
            self.trig_queued = true;
            return false;
        }
        if fired {
            return true;
        }
        if !busy && self.trig_queued {
            self.trig_queued = false;
            return true;
        }
        false
    }

    /// A press that came before the model was loaded, kept for the first idle frame
    /// (`imageForInference`'s `_trigQueued`).
    pub fn queue(&mut self) {
        self.trig_queued = true;
    }

    /// `liveRunDue(nodeId, frameDue, deltaTime, now)`.
    pub fn due(&mut self, frame_due: bool, delta_time: f64, now: f64) -> bool {
        let prev = self.live_dt.unwrap_or(delta_time);
        let dt = prev * 0.9 + delta_time * 0.1;
        self.live_dt = Some(dt);
        if !frame_due {
            return false;
        }
        let last_at = self.live_last_at.unwrap_or(f64::NEG_INFINITY);
        let latency = self.live_latency.unwrap_or(0.0);
        let slow = dt > 0.0 && 1.0 / dt < SLOW_FPS;
        let gap = js_min(4000.0, latency * MIN_LIVE_GAP_FACTOR * if slow { 2.0 } else { 1.0 });
        now - last_at >= gap
    }

    /// `liveRunStarted(nodeId, now)`.
    pub fn started(&mut self, now: f64) {
        self.live_last_at = Some(now);
    }

    /// `liveRunFinished(nodeId, latencyMs)`.
    pub fn finished(&mut self, latency_ms: f64) {
        self.live_latency = Some(latency_ms);
    }
}

/// A depth map the node got, kept as the one object it is in the app (a rebuild is for a new one).
struct Depth {
    map: DepthMap,
    /// `depth.data` as the node hands it on.
    data: Value,
}

/// `nodeCache` for an AI node: Depth's, and `runModelInference`'s ([`super::infer`]).
#[derive(Default)]
pub(super) struct Cached {
    pub(super) live: LiveCadence,
    pub(super) last_frame: Option<f64>,
    loading: Option<bool>,
    depth: Option<Arc<Depth>>,
    depth_error: Option<String>,
    /// `:lastResult`, `:lastError`, `:done`.
    pub(super) result: Option<Value>,
    pub(super) error: Option<String>,
    pub(super) done: bool,
    /// Sentiment's `:lastText`.
    pub(super) last_text: Option<String>,
    /// Segment Anything's `:segError`, `:score`, `:result`, `:encoded` and `:point`.
    pub(super) segment: super::segment_anything::SegmentCache,
}

/// `depthEstimateState`: the canvas the map is drawn on and its texture.
struct DepthState {
    canvas: Option<CanvasId>,
    texture: Value,
    built_from: Option<Arc<Depth>>,
    built_colorize: Value,
}

/// An estimate asked for: the node, and when (`startedAt`).
struct Asked {
    node: String,
    ticket: Ticket,
    started_at: f64,
}

/// The AI module (registry/ai/shared.ts): Depth's `nodeCache`, `pendingOperations`,
/// `disposedNodes` and `depthEstimateState`, and the estimates in flight (they aren't the cache's:
/// one asked before a Stop lands after it); the live detectors' the same ([`super::detect`]). One
/// module, so the worker's answers land once a frame.
#[derive(Default)]
pub struct AiModule {
    cache: HashMap<String, Cached>,
    pub(super) pending: HashSet<String>,
    pub(super) disposed: HashSet<String>,
    /// `runModelInference`'s operations in flight: the node, its answer's ticket, and which call.
    pub(super) inferring: Vec<super::infer::Running>,
    states: HashMap<String, DepthState>,
    asked: Vec<Asked>,
    pub(crate) detect: super::detect::DetectModule,
    pub(crate) stt: super::stt::SttModule,
    pub(crate) segment: super::segment_anything::SegmentModule,
}

impl AiModule {
    /// Speech Recognition's part, with the pending operations and the disposed nodes.
    pub(super) fn stt_parts(&mut self) -> (&mut super::stt::SttModule, &mut HashSet<String>, &HashSet<String>) {
        (&mut self.stt, &mut self.pending, &self.disposed)
    }

    pub(super) fn cached(&mut self, id: &str) -> &mut Cached {
        self.cache.entry(id.to_owned()).or_default()
    }

    /// `disposeDepthNode`: the texture and canvas let go of.
    fn dispose_state(state: DepthState, net: &mut dyn Net) {
        if let (Some(canvas), Some(g)) = (state.canvas, net.gfx()) {
            g.canvas_free(canvas);
        }
    }

    /// The estimates that landed: each operation's continuation, in the order asked.
    fn settle(&mut self, net: &mut dyn Net, clock: &mut dyn Clock) {
        let mut waiting = Vec::new();
        for asked in std::mem::take(&mut self.asked) {
            let Some(answer) = net.ai_depth_answer(asked.ticket) else {
                waiting.push(asked);
                continue;
            };
            let id = asked.node;
            match answer {
                Ok(map) => {
                    // `liveRunFinished(ctx.nodeId, performance.now() - startedAt)`, read as the
                    // answer lands.
                    let now = net.ai_perf_between_frames().unwrap_or_else(|| clock.performance_now());
                    self.cached(&id).live.finished(now - asked.started_at);
                    if !self.disposed.contains(&id) {
                        let data = Value::array(map.data.iter().map(|v| Value::Num(*v)).collect());
                        let c = self.cached(&id);
                        c.depth = Some(Arc::new(Depth { map, data }));
                        c.loading = Some(false);
                        c.depth_error = None;
                    }
                }
                Err(message) => {
                    let c = self.cached(&id);
                    c.loading = Some(false);
                    c.depth_error = Some(message);
                }
            }
            self.pending.remove(&id);
        }
        self.asked = waiting;
    }
}

impl Shared for AiModule {
    /// The worker's answers land; their continuations run when the next Depth node does (after a
    /// recording's landings, which come after its Stop, as the browser's do).
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        net.ai_frame_start();
    }

    /// `resetAINodeDisposal`: the nodes work again after Play.
    fn on_start(&mut self) {
        self.disposed.clear();
        self.detect.on_start();
    }

    /// `disposeAllAINodes`: every node that kept something marked disposed, its texture let go of,
    /// the cache and pending operations cleared.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        self.disposed.extend(self.cache.keys().cloned());
        self.disposed.extend(self.pending.iter().cloned());
        self.abort_asks(net, None);
        for (_, state) in self.states.drain() {
            AiModule::dispose_state(state, net);
        }
        self.cache.clear();
        self.pending.clear();
        self.detect.dispose_all(net);
        self.segment.dispose_all(net);
        let stt = self.stt.dispose_all(net);
        self.disposed.extend(stt);
    }

    /// `gcAIState`: what removed nodes kept, and those nodes marked disposed.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.cache.keys().chain(self.pending.iter()).filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            self.cache.remove(&id);
            self.pending.remove(&id);
            self.abort_asks(net, Some(&id));
            self.disposed.insert(id);
        }
        let dead: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in dead {
            if let Some(state) = self.states.remove(&id) {
                AiModule::dispose_state(state, net);
            }
        }
        self.detect.gc(valid, net);
        self.segment.gc(valid, net);
        self.stt.gc(valid, net);
    }
}

/// `depthColor(t)`: a cheap jet colormap.
pub fn depth_color(t: f64) -> [f64; 3] {
    let clamp = |v: f64| js_max(0.0, js_min(1.0, v));
    let c = |k: f64| js_round(255.0 * clamp(1.5 - (4.0 * t - k).abs()));
    [c(3.0), c(2.0), c(1.0)]
}

/// A number stored into a `Uint8ClampedArray`: clamped, rounded half to even, NaN as 0.
pub(super) fn clamped(v: f64) -> u8 {
    if v.is_nan() {
        return 0;
    }
    let v = v.clamp(0.0, 255.0);
    let r = v.round();
    // Halfway: to even.
    let r = if (v - v.trunc()) == 0.5 && r % 2.0 != 0.0 { r - 1.0 } else { r };
    r as u8
}

/// The map as the node paints it: grey, or jet where Colorize is on.
fn paint(map: &DepthMap, colorize: bool) -> Vec<u8> {
    let n = (map.width * map.height) as usize;
    let mut rgba = vec![0u8; n * 4];
    for i in 0..n {
        let g = if map.channels == 1 { map.data.get(i) } else { map.data.get(i * map.channels as usize) }
            .copied()
            .unwrap_or(f64::NAN);
        let [r, gg, b] = if colorize { depth_color(g / 255.0) } else { [g, g, g] };
        rgba[i * 4] = clamped(r);
        rgba[i * 4 + 1] = clamped(gg);
        rgba[i * 4 + 2] = clamped(b);
        rgba[i * 4 + 3] = 255;
    }
    rgba
}

/// `isSupportedImageInput(source)` for what reaches a native node: a texture or a `<video>`.
pub(crate) fn supported(source: &Value) -> bool {
    latch_core::gfx::texture_name(source).is_some() || video_number(source).is_some()
}

/// A picture read back ([`read_back`]): what names it (a texture's handle, or `image-data#<n>`),
/// its size, and the pixels of a canvas read.
pub(crate) struct Read {
    pub image: Value,
    pub width: u32,
    pub height: u32,
    pub pixels: Option<latch_core::canvas::ImageData>,
}

/// `convertToImageData(source)`: what was read. A texture is read back through the scratch
/// canvas, which then holds it; a `<video>` is drawn on it and read.
pub(crate) fn read_back(net: &mut dyn Net, source: &Value) -> Option<Read> {
    if video_number(source).is_some() {
        // `videoElementToImageData`: `videoWidth || width || 640`, `videoHeight || height || 480`.
        let (w, h) = net.video_size(source).unwrap_or((0.0, 0.0));
        let side = |s: f64, d: f64| if s == 0.0 || s.is_nan() { d } else { s };
        let (w, h) = (side(w, 640.0), side(h, 480.0));
        let g = net.gfx()?;
        let canvas = g.canvas_shared(SCRATCH)?;
        g.canvas_draw(canvas, &[Op::Width(w), Op::Height(h), Op::DrawImage(source.clone(), 0.0, 0.0, w, h)]);
        let read = g.canvas_read(canvas, Ok([0, 0, w as i64, h as i64]))?;
        let image = Value::Opaque(format!("handle:image-data#{}", read.id));
        return Some(Read { image, width: read.width, height: read.height, pixels: Some(read) });
    }
    let g = net.gfx()?;
    let (texture, w, h) = drawable(g, source)?;
    // `getScratchCanvas(w, h)`: sized, then the texture rendered into it.
    if let Some(canvas) = g.canvas_shared(SCRATCH) {
        g.canvas_draw(canvas, &[Op::Width(w), Op::Height(h)]);
    }
    Some(Read { image: texture, width: w as u32, height: h as u32, pixels: None })
}

/// The node: everything it keeps is the AI module's.
#[derive(Default)]
pub struct DepthEstimation;

impl DepthEstimation {
    /// The outputs of a frame that got this far: the texture, the map, Loading and the error.
    fn served(module: &AiModule, id: &str, depth_error: &str) -> Outputs {
        let mut out = Outputs::new();
        out.insert("texture".into(), module.states.get(id).map_or(Value::Null, |s| s.texture.clone()));
        let depth = module.cache.get(id).and_then(|c| c.depth.clone());
        out.insert(
            "depth".into(),
            depth.map_or(Value::Null, |d| {
                let mut m = Map::new();
                m.insert("width".into(), Value::Num(f64::from(d.map.width)));
                m.insert("height".into(), Value::Num(f64::from(d.map.height)));
                m.insert("data".into(), d.data.clone());
                Value::object(m)
            }),
        );
        out.insert("loading".into(), Value::Bool(loading(module, id)));
        out.insert("error".into(), Value::from(depth_error));
        out
    }
}

/// `pendingOperations.has(id) || getCached(`${id}:loading`, false)`.
fn loading(module: &AiModule, id: &str) -> bool {
    module.pending.contains(id) || module.cache.get(id).and_then(|c| c.loading).unwrap_or(false)
}

impl Node for DepthEstimation {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let source = ctx.input("source").clone();
        let trigger = ctx.input("trigger").clone();
        let model = match ctx.control("model") {
            v if v.truthy() => to_js_string(v),
            _ => DEFAULT_MODEL.to_owned(),
        };
        let interval = ctx.control_or("interval", Value::Num(30.0));
        let colorize = ctx.control_or("colorize", Value::Bool(false));
        let (frame, dt) = (ctx.frame_count, ctx.delta_time);
        let (module, net, clock) = ctx.shared_net::<AiModule>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("depth-estimation runs with a host"));
        };
        // What landed since: each operation's continuation, before any node reads the cache.
        module.settle(net, &mut *clock);

        module.states.entry(id.clone()).or_insert_with(|| DepthState {
            canvas: None,
            texture: Value::Null,
            built_from: None,
            built_colorize: Value::Undefined,
        });
        let depth_error = module.cache.get(&id).and_then(|c| c.depth_error.clone()).unwrap_or_default();
        // Before any early return: the trigger's edge moves every frame.
        let busy = module.pending.contains(&id);
        let has_trigger = module.cached(&id).live.trigger_fired(&trigger, busy);

        if !supported(&source) {
            let mut out = Outputs::new();
            out.insert("texture".into(), module.states[&id].texture.clone());
            out.insert("loading".into(), Value::Bool(loading(module, &id)));
            out.insert("error".into(), Value::from(depth_error.as_str()));
            if source.truthy() {
                out.insert("_error".into(), Value::from(UNSUPPORTED));
            }
            return Ok(out);
        }

        // An unloaded model is asked for, not loaded.
        match net.ai_model(TASK, &model) {
            AiModel::Loaded => {}
            state => {
                net.ai_model_need(&id, Some((TASK, &model)));
                let downloading = state == AiModel::Loading;
                let mut out = Outputs::new();
                out.insert("texture".into(), module.states[&id].texture.clone());
                out.insert("loading".into(), Value::Bool(downloading));
                out.insert("error".into(), Value::from(if downloading { "" } else { NOT_LOADED }));
                return Ok(out);
            }
        }
        net.ai_model_need(&id, None);

        let last_frame = module.cache.get(&id).and_then(|c| c.last_frame).unwrap_or(-1.0);
        let due = has_trigger || last_frame < 0.0 || frame - last_frame >= to_number(&interval);
        let image = if !module.pending.contains(&id) && {
            let now = clock.performance_now();
            module.cached(&id).live.due(due, dt, now)
        } {
            read_back(net, &source)
        } else {
            None
        };
        if let Some(Read { image, width: w, height: h, .. }) = image {
            let started = clock.performance_now();
            let started_at = clock.performance_now();
            let c = module.cached(&id);
            c.last_frame = Some(frame);
            c.loading = Some(true);
            c.live.started(started);
            let ticket = net.ai_estimate_depth(&image, w, h, &model);
            module.asked.push(Asked { node: id.clone(), ticket, started_at });
            module.pending.insert(id.clone());
        }

        // A new map, or Colorize changed: painted again.
        let depth = module.cache.get(&id).and_then(|c| c.depth.clone());
        let state = module.states.get_mut(&id).expect("made above");
        if let Some(d) = depth
            && d.map.width > 0
            && !d.map.data.is_empty()
            && (state.built_from.as_ref().is_none_or(|b| !Arc::ptr_eq(b, &d))
                || !strict_eq(&state.built_colorize, &colorize))
        {
            state.built_from = Some(d.clone());
            state.built_colorize = colorize.clone();
            let rgba = paint(&d.map, colorize.truthy());
            let (w, h) = (d.map.width, d.map.height);
            if let Some(g) = net.gfx() {
                paint_texture(g, state, w, h, rgba);
            }
        }
        Ok(DepthEstimation::served(module, &id, &depth_error))
    }
}

/// The map put on the node's canvas (sized to it), and the canvas uploaded: its texture made the
/// first time (`createTexture(canvas)`, unnamed), uploaded again after (`updateTexture`).
fn paint_texture(g: &mut dyn Gfx, state: &mut DepthState, w: u32, h: u32, rgba: Vec<u8>) {
    let canvas = match state.canvas {
        Some(c) => c,
        None => match g.canvas_new("") {
            Some(c) => *state.canvas.insert(c),
            None => return,
        },
    };
    let (fw, fh) = (f64::from(w), f64::from(h));
    let pixels = latch_core::canvas::ImageData { id: 0, width: w, height: h, rgba };
    g.canvas_draw(canvas, &[Op::Width(fw), Op::Height(fh), Op::PutImageData(Arc::new(pixels), 0.0, 0.0)]);
    if let Some(t) = g.canvas_publish(canvas, w, h) {
        state.texture = t;
    }
}
