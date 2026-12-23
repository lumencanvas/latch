//! registry/ai/segment-anything (Segment Anything): the mask of whatever is under a point, and
//! the cut-out, through the host's AI service ([`Net::ai_segment`], SlimSAM). The picture is read
//! back again on the frame interval or a trigger; a point moved alone decodes against the picture
//! encoded last (the worker reuses its embedding), and cuts that one out. A run waits for the one
//! out and for the live cadence (`liveRunDue`). Each answer becomes two canvas-backed textures,
//! the mask white on black and the picture where the mask is set, over Background, built once
//! each; the preview is the cut-out (`_display`, its canvas: natively the same surface).
//!
//! The state is the AI module's ([`AiModule`]): the cache, the pending runs and the disposed
//! nodes are shared with the other AI nodes, as `registry/ai/shared.ts`'s are, and so are their
//! quirks (an answer asked before Stop lands after Play, and its `finally` clears the pending
//! flag of the run asked since).

use super::depth::{AiModule, read_back, supported};
use latch_core::canvas::{CanvasId, ImageData, Op};
use latch_core::clock::Clock;
use latch_core::net::{AiModel, Net, SegmentAsk, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{to_fixed, to_js_string, to_number};
use std::collections::HashMap;
use std::sync::Arc;

pub const NODES: &[Ported] =
    &[Ported::new::<SegmentAnything>("segment-anything").faked_tests("they mock the AI service and the renderer")];

const TASK: &str = "mask-generation";
/// The catalog's default (`getDefaultModel('mask-generation')`).
pub const DEFAULT_MODEL: &str = "Xenova/slimsam-77-uniform";
const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";
const UNSUPPORTED: &str = "Unsupported source. Connect a texture or video feed.";

/// An answer kept for the node (`:result`): the worker's mask, and the picture it was asked of.
pub(super) struct Segmented {
    res: Value,
    image: Arc<ImageData>,
}

/// What `nodeCache` holds for the node.
#[derive(Default)]
pub(super) struct SegmentCache {
    error: Option<String>,
    score: Option<Value>,
    result: Option<Arc<Segmented>>,
    encoded: Option<Arc<ImageData>>,
    point: Option<String>,
}

/// `SegmentState`: the two canvases and their textures, and the answer they were built from.
struct State {
    mask_canvas: Option<CanvasId>,
    cut_canvas: Option<CanvasId>,
    mask: Value,
    cutout: Value,
    built_from: Option<Arc<Segmented>>,
}

impl Default for State {
    fn default() -> Self {
        State { mask_canvas: None, cut_canvas: None, mask: Value::Null, cutout: Value::Null, built_from: None }
    }
}

/// A run out: the node, its ticket, when it started and the picture it sent.
struct Asked {
    node: String,
    ticket: Ticket,
    started_at: f64,
    image: Arc<ImageData>,
}

/// `segmentState`, and the runs out (they aren't the cache's: one asked before a Stop lands after
/// it).
#[derive(Default)]
pub struct SegmentModule {
    states: HashMap<String, State>,
    asked: Vec<Asked>,
}

impl SegmentModule {
    /// `disposeSegmentNode`: the textures and canvases let go of.
    fn dispose_state(state: State, net: &mut dyn Net) {
        if let Some(g) = net.gfx() {
            for c in [state.mask_canvas, state.cut_canvas].into_iter().flatten() {
                g.canvas_free(c);
            }
        }
    }

    pub(crate) fn dispose_all(&mut self, net: &mut dyn Net) {
        for (_, state) in self.states.drain() {
            SegmentModule::dispose_state(state, net);
        }
    }

    pub(crate) fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let dead: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in dead {
            if let Some(state) = self.states.remove(&id) {
                SegmentModule::dispose_state(state, net);
            }
        }
    }
}

/// The runs that landed: each one's continuation, in the order asked.
fn settle(module: &mut AiModule, net: &mut dyn Net, clock: &mut dyn Clock) {
    let mut waiting = Vec::new();
    for asked in std::mem::take(&mut module.segment.asked) {
        let Some(answer) = net.ai_infer_answer(asked.ticket) else {
            waiting.push(asked);
            continue;
        };
        let id = asked.node;
        match answer {
            Ok(res) => {
                let now = net.ai_perf_between_frames().unwrap_or_else(|| clock.performance_now());
                module.cached(&id).live.finished(now - asked.started_at);
                if !module.disposed.contains(&id) {
                    let score = match &res {
                        Value::Object(o) => o.get("score").cloned().unwrap_or(Value::Undefined),
                        _ => Value::Undefined,
                    };
                    let c = &mut module.cached(&id).segment;
                    c.result = Some(Arc::new(Segmented { res, image: asked.image }));
                    c.score = Some(score);
                    c.error = None;
                }
            }
            Err(message) => module.cached(&id).segment.error = Some(message),
        }
        module.pending.remove(&id);
    }
    module.segment.asked = waiting;
}

/// `clamp01`: a finite number held to 0–1, anything else the middle.
fn clamp01(v: f64) -> f64 {
    if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.5 }
}

/// The picture read for a run: a texture's pixels as rendered, or a `<video>`'s drawn and read.
fn read_pixels(net: &mut dyn Net, source: &Value) -> Option<Arc<ImageData>> {
    let read = read_back(net, source)?;
    match read.pixels {
        Some(p) => Some(Arc::new(p)),
        None => net.gfx()?.texture_pixels(&read.image, read.width, read.height).map(Arc::new),
    }
}

/// `buildTextures`: the mask white on black, and the picture's pixels where it is set over
/// Background (`black`, `white`, or `transparent` for none), each put on its canvas and uploaded.
fn build(net: &mut dyn Net, state: &mut State, seg: &Segmented, background: &Value) {
    let Value::Object(res) = &seg.res else { return };
    let side = |k: &str| match res.get(k) {
        Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 1.0 && *n <= f64::from(u16::MAX) => Some(*n as usize),
        _ => None,
    };
    let (Some(width), Some(height)) = (side("width"), side("height")) else { return };
    let data: &[Value] = match res.get("data") {
        Some(Value::Array(a)) => a,
        _ => &[],
    };
    let is = |s: &str| matches!(background, Value::Str(b) if b == s);
    let bg = if is("white") { 255 } else { 0 };
    let opaque_bg = !is("transparent");
    let image = &seg.image;
    let (iw, ih) = (image.width as usize, image.height as usize);
    let same_size = iw == width && ih == height;
    let mut mask = vec![0u8; width * height * 4];
    let mut cut = vec![0u8; width * height * 4];
    for i in 0..width * height {
        let on = data.get(i).is_some_and(|v| to_number(v) > 0.0);
        let v = if on { 255 } else { 0 };
        mask[i * 4..i * 4 + 3].fill(v);
        mask[i * 4 + 3] = 255;
        // Masks come back at the source size; if not, the source is sampled by position.
        let si = if same_size { i } else { (i / width) * ih / height * iw + (i % width) * iw / width };
        let px = |k: usize| image.rgba.get(si * 4 + k).copied().unwrap_or(0);
        for k in 0..3 {
            cut[i * 4 + k] = if on { px(k) } else { bg };
        }
        cut[i * 4 + 3] = if on || opaque_bg { 255 } else { 0 };
    }
    let Some(g) = net.gfx() else { return };
    let (w, h) = (width as u32, height as u32);
    for (canvas, texture, rgba) in
        [(&mut state.mask_canvas, &mut state.mask, mask), (&mut state.cut_canvas, &mut state.cutout, cut)]
    {
        let c = match *canvas {
            Some(c) => c,
            None => match g.canvas_new("") {
                Some(c) => *canvas.insert(c),
                None => return,
            },
        };
        let pixels = ImageData { id: 0, width: w, height: h, rgba };
        g.canvas_draw(
            c,
            &[Op::Width(f64::from(w)), Op::Height(f64::from(h)), Op::PutImageData(Arc::new(pixels), 0.0, 0.0)],
        );
        if let Some(t) = g.canvas_publish(c, w, h) {
            *texture = t;
        }
    }
}

#[derive(Default)]
pub struct SegmentAnything;

impl Node for SegmentAnything {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let source = ctx.input("source").clone();
        let read = |ctx: &Ctx<'_>, k: &str| {
            let v = match ctx.input(k) {
                Value::Undefined | Value::Null => match ctx.control(k) {
                    Value::Undefined | Value::Null => Value::Num(0.5),
                    v => v.clone(),
                },
                v => v.clone(),
            };
            clamp01(to_number(&v))
        };
        let (x, y) = (read(ctx, "x"), read(ctx, "y"));
        let interval = ctx.control_or("interval", Value::Num(15.0));
        let background = ctx.control_or("background", Value::from("transparent"));
        let model = match ctx.control("model") {
            v if v.truthy() => to_js_string(v),
            _ => DEFAULT_MODEL.to_owned(),
        };
        let trigger = ctx.input("trigger").clone();
        let (frame, dt) = (ctx.frame_count, ctx.delta_time);

        let (module, net, clock) = ctx.shared_net::<AiModule>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("segment-anything runs with a host"));
        };
        settle(module, net, &mut *clock);
        module.segment.states.entry(id.clone()).or_default();
        let fired = module.trigger_fired(&id, &trigger);
        let seg_error = module.cached(&id).segment.error.clone().unwrap_or_default();

        let mut out = Outputs::new();
        let emit = |module: &mut AiModule, out: &mut Outputs, loading: bool, error: &str| {
            let state = &module.segment.states[&id];
            out.insert("cutout".into(), state.cutout.clone());
            if !state.cutout.is_nullish() {
                out.insert("_display".into(), state.cutout.clone());
            }
            out.insert("mask".into(), state.mask.clone());
            let score = module.cached(&id).segment.score.clone().filter(|s| !matches!(s, Value::Undefined));
            out.insert("score".into(), score.unwrap_or(Value::Num(0.0)));
            out.insert("loading".into(), Value::Bool(loading));
            out.insert("error".into(), Value::from(error));
        };

        if !supported(&source) {
            if source.truthy() {
                out.insert("_error".into(), Value::from(UNSUPPORTED));
            }
            let loading = module.pending.contains(&id);
            emit(module, &mut out, loading, &seg_error);
            return Ok(out);
        }
        match net.ai_model(TASK, &model) {
            AiModel::Loaded => net.ai_model_need(&id, None),
            state => {
                net.ai_model_need(&id, Some((TASK, &model)));
                let downloading = state == AiModel::Loading;
                emit(module, &mut out, downloading, if downloading { "" } else { NOT_LOADED });
                return Ok(out);
            }
        }

        // The image encoder is the expensive part: re-encode on the frame interval or a trigger;
        // a moved point alone (same image) only re-runs the small prompt decoder.
        let c = module.cached(&id);
        let last_frame = c.last_frame.unwrap_or(-1.0);
        let image_due = fired || last_frame < 0.0 || frame - last_frame >= to_number(&interval);
        let point = format!("{},{}", to_fixed(x, 3), to_fixed(y, 3));
        let point_moved = c.segment.point.as_deref().unwrap_or("") != point;
        if !module.pending.contains(&id) && {
            let now = clock.performance_now();
            module.cached(&id).live.due(image_due || point_moved, dt, now)
        } {
            let encoded = module.cached(&id).segment.encoded.clone();
            let reuse = !image_due && encoded.is_some();
            let image = if reuse { encoded } else { read_pixels(net, &source) };
            if let Some(image) = image {
                let c = module.cached(&id);
                if !reuse {
                    c.segment.encoded = Some(image.clone());
                }
                if image_due {
                    c.last_frame = Some(frame);
                }
                c.segment.point = Some(point);
                c.live.started(clock.performance_now());
                let started_at = clock.performance_now();
                let points = [(x, y, 1.0)];
                let ask = SegmentAsk { model: &model, image: &image, points: &points, reuse, key: &id };
                let ticket = net.ai_segment(&ask);
                module.pending.insert(id.clone());
                module.segment.asked.push(Asked { node: id.clone(), ticket, started_at, image });
            }
        }

        let latest = module.cached(&id).segment.result.clone();
        let state = module.segment.states.get_mut(&id).expect("made above");
        if let Some(latest) = latest
            && !state.built_from.as_ref().is_some_and(|b| Arc::ptr_eq(b, &latest))
        {
            state.built_from = Some(latest.clone());
            build(net, state, &latest, &background);
        }
        let loading = module.pending.contains(&id);
        emit(module, &mut out, loading, &seg_error);
        Ok(out)
    }
}
