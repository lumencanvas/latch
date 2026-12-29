//! The SlimSAM nodes, through the host's AI service ([`Net::ai_segment`]).
//!
//! registry/ai/segment-anything (Segment Anything): the mask of whatever is under a point, and the
//! cut-out. The picture is read back again on the frame interval or a trigger; a point moved alone
//! decodes against the picture encoded last (the worker reuses its embedding), and cuts that one
//! out. Each answer becomes two canvas-backed textures, the mask white on black and the picture
//! where the mask is set, over Background, built once each; the preview is the cut-out.
//!
//! registry/ai/segment-everything (Segment Everything): every object as a coloured segment (the
//! maths is the worker's, `services/ai/segmentEverything.ts`): the segments, the picture with them
//! over it at Overlay Opacity, any one as a mask, and their list. A picture is read on the interval
//! or a trigger and sent only if it changed (a fingerprint of about 4,000 pixels); changed
//! settings alone decode against the one encoded. The textures are built again for a new answer,
//! Mask Index or opacity; the preview is the overlay.
//!
//! A run waits for the one out and for the live cadence (`liveRunDue`). A preview is a canvas the
//! node shows (`_display`): natively the same surface as its texture. The state is the AI
//! module's ([`AiModule`]): the cache, the pending runs and the disposed nodes are shared with the
//! other AI nodes, as `registry/ai/shared.ts`'s are, and so are their quirks (an answer asked
//! before Stop lands after Play, and its `finally` clears the pending flag of the run asked since).

use super::depth::{AiModule, read_back, supported};
use latch_core::canvas::{CanvasId, ImageData, Op};
use latch_core::clock::Clock;
use latch_core::net::{AiModel, Net, SegmentAsk, SegmentWhat, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_round, number_to_string, to_fixed, to_int32, to_js_string, to_number};
use latch_value::{Value, strict_eq};
use std::collections::HashMap;
use std::sync::Arc;

pub const NODES: &[Ported] = &[
    Ported::new::<SegmentAnything>("segment-anything").faked_tests("they mock the AI service and the renderer"),
    Ported::new::<SegmentEverything>("segment-everything").faked_tests("they mock the AI service and the renderer"),
];

const TASK: &str = "mask-generation";
/// The catalog's default (`getDefaultModel('mask-generation')`).
pub const DEFAULT_MODEL: &str = "Xenova/slimsam-77-uniform";
const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";
const UNSUPPORTED: &str = "Unsupported source. Connect a texture or video feed.";

/// An answer kept for the node (`:result`): the worker's masks, and the picture they're of.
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
    /// Segment Everything's: the encoded picture's fingerprint, and `:settings`.
    print: u32,
    settings: Option<String>,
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

/// `everythingStates`: the three canvases (segments, overlay, mask) and their textures, and what
/// they were built from (the answer, Mask Index and the opacity).
struct Everything {
    canvases: [Option<CanvasId>; 3],
    textures: [Value; 3],
    built_from: Option<Arc<Segmented>>,
    built_index: f64,
    built_opacity: f64,
}

impl Default for Everything {
    fn default() -> Self {
        Everything {
            canvases: [None; 3],
            textures: [Value::Null, Value::Null, Value::Null],
            built_from: None,
            built_index: -1.0,
            built_opacity: -1.0,
        }
    }
}

/// A run out: the node, its ticket, when it started, the picture it sent, and whether it keeps the
/// answer's score (Segment Anything's).
struct Asked {
    node: String,
    ticket: Ticket,
    started_at: f64,
    image: Arc<ImageData>,
    scored: bool,
}

/// `segmentState` and `everythingStates`, and the runs out (they aren't the cache's: one asked
/// before a Stop lands after it).
#[derive(Default)]
pub struct SegmentModule {
    states: HashMap<String, State>,
    everything: HashMap<String, Everything>,
    asked: Vec<Asked>,
}

impl SegmentModule {
    /// `disposeSegmentNode` and `everythingStates`' dispose: the textures and canvases let go of.
    fn free(canvases: impl IntoIterator<Item = Option<CanvasId>>, net: &mut dyn Net) {
        if let Some(g) = net.gfx() {
            for c in canvases.into_iter().flatten() {
                g.canvas_free(c);
            }
        }
    }

    pub(crate) fn dispose_all(&mut self, net: &mut dyn Net) {
        for (_, s) in self.states.drain() {
            SegmentModule::free([s.mask_canvas, s.cut_canvas], net);
        }
        for (_, s) in self.everything.drain() {
            SegmentModule::free(s.canvases, net);
        }
    }

    pub(crate) fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let dead: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in dead {
            if let Some(s) = self.states.remove(&id) {
                SegmentModule::free([s.mask_canvas, s.cut_canvas], net);
            }
        }
        let dead: Vec<String> = self.everything.keys().filter(|id| !valid(id)).cloned().collect();
        for id in dead {
            if let Some(s) = self.everything.remove(&id) {
                SegmentModule::free(s.canvases, net);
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
                    if asked.scored {
                        c.score = Some(score);
                    }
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

/// One of the worker's `Uint8Array`s: a live host's bytes, or a recording's numbers.
enum Bytes<'a> {
    Raw(&'a [u8]),
    Numbers(&'a [Value]),
}

impl<'a> Bytes<'a> {
    fn of(v: Option<&'a Value>) -> Bytes<'a> {
        match v {
            Some(Value::Bytes(b)) => Bytes::Raw(b),
            Some(Value::Array(a)) => Bytes::Numbers(a),
            _ => Bytes::Numbers(&[]),
        }
    }

    /// `array[i]`, if it's there.
    fn get(&self, i: usize) -> Option<Value> {
        match self {
            Bytes::Raw(b) => b.get(i).map(|&x| Value::Num(f64::from(x))),
            Bytes::Numbers(a) => a.get(i).cloned(),
        }
    }
}

/// `buildTextures`: the mask white on black, and the picture's pixels where it is set over
/// Background (`black`, `white`, or `transparent` for none), each put on its canvas and uploaded.
fn build(net: &mut dyn Net, state: &mut State, seg: &Segmented, background: &Value) {
    let Value::Object(res) = &seg.res else { return };
    let (Some(width), Some(height)) = (side_of(res, "width"), side_of(res, "height")) else { return };
    let data = Bytes::of(res.get("data"));
    let is = |s: &str| matches!(background, Value::Str(b) if b == s);
    let bg = if is("white") { 255 } else { 0 };
    let opaque_bg = !is("transparent");
    let image = &seg.image;
    let (iw, ih) = (image.width as usize, image.height as usize);
    let same_size = iw == width && ih == height;
    let mut mask = vec![0u8; width * height * 4];
    let mut cut = vec![0u8; width * height * 4];
    for i in 0..width * height {
        let on = data.get(i).is_some_and(|v| to_number(&v) > 0.0);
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
    let (w, h) = (width as u32, height as u32);
    upload(net, &mut state.mask_canvas, &mut state.mask, w, h, mask);
    upload(net, &mut state.cut_canvas, &mut state.cutout, w, h, cut);
}

/// Pixels put on a node's canvas (sized to them, made the first time) and the canvas uploaded:
/// its texture made the first time (`createTexture(canvas)`, unnamed), uploaded again after.
fn upload(net: &mut dyn Net, canvas: &mut Option<CanvasId>, texture: &mut Value, w: u32, h: u32, rgba: Vec<u8>) {
    let Some(g) = net.gfx() else { return };
    let c = match *canvas {
        Some(c) => c,
        None => match g.canvas_new("") {
            Some(c) => *canvas.insert(c),
            None => return,
        },
    };
    let pixels = ImageData { id: 0, width: w, height: h, rgba: rgba.into() };
    g.canvas_draw(
        c,
        &[Op::Width(f64::from(w)), Op::Height(f64::from(h)), Op::PutImageData(Arc::new(pixels), 0.0, 0.0)],
    );
    if let Some(t) = g.canvas_publish(c, w, h) {
        *texture = t;
    }
}

/// A side of an answer's picture: a whole number of pixels, at least 1.
fn side_of(res: &latch_value::Map, k: &str) -> Option<usize> {
    match res.get(k) {
        Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 1.0 && *n <= f64::from(u16::MAX) => Some(*n as usize),
        _ => None,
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
                let what = SegmentWhat::Points(&points);
                let ask = SegmentAsk { model: &model, image: &image, what, reuse, key: &id };
                let ticket = net.ai_segment(&ask);
                module.pending.insert(id.clone());
                module.segment.asked.push(Asked { node: id.clone(), ticket, started_at, image, scored: true });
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

/// `clamp(v, lo, hi)` (Segment Everything's): a finite number held to the range, anything else `lo`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() { hi.min(lo.max(v)) } else { lo }
}

/// `fingerprint(image)`: a cheap check for "the same picture", a hash of about 4,000 pixels spread
/// over it.
fn fingerprint(image: &ImageData) -> u32 {
    let d = &image.rgba;
    let step = 4usize.max(d.len() / 4096 / 4 * 4);
    let mut h: u32 = 2_166_136_261;
    for i in (0..d.len()).step_by(step) {
        let px = |k: usize| u32::from(d.get(i + k).copied().unwrap_or(0));
        h = (h ^ (px(0) | px(1) << 8 | px(2) << 16)).wrapping_mul(16_777_619);
    }
    h
}

/// `segmentColor(k)`: hues a golden angle apart, so neighbours in the list differ.
fn segment_color(k: usize) -> [f64; 3] {
    let h = ((k as f64 * 137.508) % 360.0) / 60.0;
    let (s, l) = (0.7, 0.55);
    let c = (1.0 - (2.0 * l - 1.0_f64).abs()) * s;
    let x = c * (1.0 - ((h % 2.0) - 1.0).abs());
    let m = l - c / 2.0;
    let [r, g, b] = if h < 1.0 {
        [c, x, 0.0]
    } else if h < 2.0 {
        [x, c, 0.0]
    } else if h < 3.0 {
        [0.0, c, x]
    } else if h < 4.0 {
        [0.0, x, c]
    } else if h < 5.0 {
        [x, 0.0, c]
    } else {
        [c, 0.0, x]
    };
    [js_round((r + m) * 255.0), js_round((g + m) * 255.0), js_round((b + m) * 255.0)]
}

/// The answer's segments (`res.segments`), none if it has none.
fn segments_of(res: &Value) -> &[Value] {
    match res {
        Value::Object(o) => match o.get("segments") {
            Some(Value::Array(a)) => a,
            _ => &[],
        },
        _ => &[],
    }
}

/// `segmentList`: each segment as a Detection (box in the picture's pixels), largest first.
fn segment_list(seg: &Segmented) -> Vec<Value> {
    let (w, h) = (f64::from(seg.image.width), f64::from(seg.image.height));
    segments_of(&seg.res)
        .iter()
        .enumerate()
        .map(|(k, s)| {
            let get = |key: &str| match s {
                Value::Object(o) => o.get(key).cloned().unwrap_or(Value::Undefined),
                _ => Value::Undefined,
            };
            let b = get("box");
            let corner = |i: usize, side: f64| {
                let v = match &b {
                    Value::Array(a) => a.get(i).cloned().unwrap_or(Value::Undefined),
                    _ => Value::Undefined,
                };
                Value::Num(to_number(&v) * side)
            };
            let mut bx = latch_value::Map::new();
            bx.insert("xmin".into(), corner(0, w));
            bx.insert("ymin".into(), corner(1, h));
            bx.insert("xmax".into(), corner(2, w));
            bx.insert("ymax".into(), corner(3, h));
            let mut item = latch_value::Map::new();
            item.insert("label".into(), Value::Str(format!("segment {k}")));
            item.insert("index".into(), Value::Num(k as f64));
            item.insert("score".into(), get("score"));
            item.insert("area".into(), get("area"));
            item.insert("box".into(), Value::object(bx));
            Value::object(item)
        })
        .collect()
}

/// `segmentPixels` and `buildTextures`: at the label map's size, Segments (each segment's colour,
/// clear elsewhere), Overlay (the picture with the colours over it at `opacity`) and Mask (segment
/// `index` white on black: its whole mask, or where the label map shows it if there are none).
fn build_everything(net: &mut dyn Net, st: &mut Everything, seg: &Segmented, index: f64, opacity: f64) {
    let Value::Object(res) = &seg.res else { return };
    let (Some(width), Some(height)) = (side_of(res, "width"), side_of(res, "height")) else { return };
    let labels = Bytes::of(res.get("labels"));
    let colors: Vec<[f64; 3]> = (0..segments_of(&seg.res).len()).map(segment_color).collect();
    let masks = res.get("masks").filter(|m| m.truthy());
    let bits = match masks {
        Some(Value::Array(a)) => Bytes::of(a.get(index as usize)),
        _ => Bytes::Numbers(&[]),
    };
    let in_mask = |i: usize| match masks {
        // `maskHas(bits, i)`.
        Some(_) => bits.get(i >> 3).is_some_and(|v| (to_int32(to_number(&v)) >> (i & 7)) & 1 == 1),
        None => labels.get(i).is_some_and(|l| strict_eq(&l, &Value::Num(index + 1.0))),
    };
    let image = &seg.image;
    let (iw, ih) = (i64::from(image.width), i64::from(image.height));
    let n = width * height;
    let (mut segments, mut overlay, mut mask) = (vec![0u8; n * 4], vec![0u8; n * 4], vec![0u8; n * 4]);
    for i in 0..n {
        let (x, y) = ((i % width) as i64, (i / width) as i64);
        let si = ((ih - 1).min(y * ih / height as i64) * iw + (iw - 1).min(x * iw / width as i64)) * 4;
        let label = &labels.get(i).unwrap_or(Value::Undefined);
        let c = if label.truthy() {
            let k = to_number(label) - 1.0;
            (k.fract() == 0.0 && k >= 0.0).then(|| colors.get(k as usize)).flatten()
        } else {
            None
        };
        let on = in_mask(i);
        for ch in 0..3 {
            let src = usize::try_from(si + ch as i64).ok().and_then(|j| image.rgba.get(j)).map(|&v| f64::from(v));
            segments[i * 4 + ch] = c.map_or(0, |c| super::depth::clamped(c[ch]));
            let over = match (c, src) {
                (Some(c), Some(s)) => s + (c[ch] - s) * opacity,
                (None, Some(s)) => s,
                (_, None) => f64::NAN,
            };
            overlay[i * 4 + ch] = super::depth::clamped(over);
            mask[i * 4 + ch] = if on { 255 } else { 0 };
        }
        segments[i * 4 + 3] = if c.is_some() { 255 } else { 0 };
        overlay[i * 4 + 3] = 255;
        mask[i * 4 + 3] = 255;
    }
    let (w, h) = (width as u32, height as u32);
    let [c0, c1, c2] = &mut st.canvases;
    let [t0, t1, t2] = &mut st.textures;
    upload(net, c0, t0, w, h, segments);
    upload(net, c1, t1, w, h, overlay);
    upload(net, c2, t2, w, h, mask);
}

#[derive(Default)]
pub struct SegmentEverything;

impl Node for SegmentEverything {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let source = ctx.input("source").clone();
        let model = match ctx.control("model") {
            v if v.truthy() => to_js_string(v),
            _ => DEFAULT_MODEL.to_owned(),
        };
        let per_side = js_round(clamp(ctx.num("perSide", 8.0), 2.0, 16.0));
        let min_score = clamp(ctx.num("minScore", 0.8), 0.0, 1.0);
        let min_area = clamp(ctx.num("minSize", 0.5), 0.0, 100.0) / 100.0;
        let max_segments = js_round(clamp(ctx.num("maxSegments", 32.0), 1.0, 64.0));
        let index = ctx.num("index", 0.0).floor().max(0.0);
        let opacity = clamp(ctx.num("opacity", 0.5), 0.0, 1.0);
        let interval = ctx.num("interval", 60.0).max(1.0);
        let trigger = ctx.input("trigger").clone();
        let (frame, dt) = (ctx.frame_count, ctx.delta_time);

        let (module, net, clock) = ctx.shared_net::<AiModule>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Err(NodeError::new("segment-everything runs with a host"));
        };
        settle(module, net, &mut *clock);
        module.segment.everything.entry(id.clone()).or_default();
        let fired = module.trigger_fired(&id, &trigger);
        let run_error = module.cached(&id).segment.error.clone().unwrap_or_default();
        let latest = module.cached(&id).segment.result.clone();

        let mut out = Outputs::new();
        let emit = |module: &mut AiModule, out: &mut Outputs, loading: bool, error: &str| {
            let st = &module.segment.everything[&id];
            out.insert("segments".into(), st.textures[0].clone());
            out.insert("overlay".into(), st.textures[1].clone());
            if !st.textures[1].is_nullish() {
                out.insert("_display".into(), st.textures[1].clone());
            }
            out.insert("mask".into(), st.textures[2].clone());
            let list = latest.as_deref().map(segment_list).unwrap_or_default();
            out.insert("count".into(), Value::Num(list.len() as f64));
            out.insert("list".into(), Value::array(list));
            out.insert("loading".into(), Value::Bool(loading));
            out.insert("error".into(), Value::from(error));
        };

        if !supported(&source) {
            if source.truthy() {
                out.insert("_error".into(), Value::from(UNSUPPORTED));
            }
            let loading = module.pending.contains(&id);
            emit(module, &mut out, loading, &run_error);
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

        // The encoder pass is the slow part: a new picture on the interval or Trigger; changed
        // settings alone decode again against the same picture.
        let c = module.cached(&id);
        let last_frame = c.last_frame.unwrap_or(-1.0);
        let encoded = c.segment.encoded.clone();
        let image_due = fired || encoded.is_none() || last_frame < 0.0 || frame - last_frame >= interval;
        let settings = [per_side, min_score, min_area, max_segments].map(number_to_string).join("|");
        let settings_changed = c.segment.settings.as_deref().unwrap_or("") != settings;
        if !module.pending.contains(&id) && {
            let now = clock.performance_now();
            module.cached(&id).live.due(image_due || settings_changed, dt, now)
        } {
            let mut sent = None;
            let mut reuse = false;
            if image_due {
                module.cached(&id).last_frame = Some(frame);
                let read = read_pixels(net, &source);
                let print = read.as_deref().map_or(0, fingerprint);
                let c = &mut module.cached(&id).segment;
                // On the interval, a picture that hasn't changed (a still image) isn't encoded again.
                let same = !fired
                    && read
                        .as_ref()
                        .zip(encoded.as_ref())
                        .is_some_and(|(r, e)| print == c.print && r.width == e.width && r.height == e.height);
                if let Some(read) = read.filter(|_| !same) {
                    c.encoded = Some(read.clone());
                    c.print = print;
                    sent = Some(read);
                } else if same && settings_changed {
                    sent = encoded;
                    reuse = true;
                }
            } else if let Some(e) = encoded {
                // Only the settings changed: decode against the picture that was encoded.
                sent = Some(e);
                reuse = true;
            }
            if let Some(image) = sent {
                let c = module.cached(&id);
                c.segment.settings = Some(settings);
                c.live.started(clock.performance_now());
                let started_at = clock.performance_now();
                let what = SegmentWhat::Everything { per_side, min_score, min_area, max_segments };
                let ask = SegmentAsk { model: &model, image: &image, what, reuse, key: &id };
                let ticket = net.ai_segment(&ask);
                module.pending.insert(id.clone());
                module.segment.asked.push(Asked { node: id.clone(), ticket, started_at, image, scored: false });
            }
        }

        let st = module.segment.everything.get_mut(&id).expect("made above");
        if let Some(latest) = &latest
            && (!st.built_from.as_ref().is_some_and(|b| Arc::ptr_eq(b, latest))
                || st.built_index != index
                || st.built_opacity != opacity)
        {
            st.built_from = Some(latest.clone());
            st.built_index = index;
            st.built_opacity = opacity;
            build_everything(net, st, latest, index, opacity);
        }
        let loading = module.pending.contains(&id);
        emit(module, &mut out, loading, &run_error);
        Ok(out)
    }
}
