//! `object-detection-yolo` and `object-detection-live` (registry/ai/object-detection-*/node.ts,
//! `runLiveDetection` in registry/ai/shared.ts): boxes around what the host's AI service finds in
//! the picture on the input ([`Net::ai_detect`]: a raw YOLO ONNX model, or the transformers
//! pipeline of a catalog model), drawn over the picture.
//!
//! The picture is read back every frame and put on the node's canvas, the last boxes drawn over it
//! (each easing for 150 ms from the nearest box of its label in the result before), with a HUD of
//! the count, the top label and the last detection's time unless Show Labels is off. A detection
//! is asked when due (the Frame Interval, or while the Trigger is held) and no sooner than twice
//! the last one's time ([`LiveCadence`]); its answer lands between frames. YOLO downloads its model
//! on the first one and the HUD says how far; Detect Objects (Live) asks for its model while it
//! isn't loaded ([`Net::ai_model_need`]), passing the picture through.
//!
//! What a node last got is the AI module's (`nodeCache`, `pendingOperations`), cleared on Stop, as
//! its canvas and texture are (`liveDetectState`). An answer that lands after Stop and before Play
//! is dropped (`disposedNodes`), but for its progress reset, and a failure isn't, as in the app.
//!
//! Boxes are taken as numbers (a string corner would concatenate in the app's easing, which no
//! model answers), and a label that isn't a string colours as one of no characters.

use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;
use std::sync::{Arc, OnceLock};

use latch_core::canvas::{Canvas2d, Op, Prop};
use latch_core::clock::Clock;
use latch_core::gfx::Gfx;
use latch_core::net::{AiModel, DetectAsk, Detector, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_pow, js_round, number_to_string, to_int32, to_js_string, to_number};
use latch_value::object::get as prop;
use latch_value::{Value, js_gt, strict_eq};

use super::depth::{AiModule, LiveCadence, Read, has_trigger_value, read_back, supported};

pub const NODES: &[Ported] = &[
    Ported::new::<ObjectDetectionYolo>("object-detection-yolo"),
    Ported::new::<ObjectDetectionLive>("object-detection-live"),
];

/// `DEFAULT_YOLO_URL`: YOLOv10s's COCO weights.
pub const DEFAULT_YOLO_URL: &str = "https://huggingface.co/onnx-community/yolov10s/resolve/main/onnx/model.onnx";
/// Detect Objects (Live)'s model with none picked.
const LIVE_MODEL: &str = "Xenova/yolos-tiny";
const TASK: &str = "object-detection";
const UNSUPPORTED: &str = "Unsupported source. Connect a texture or video feed.";
const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";
/// `BOX_EASE_MS`.
const BOX_EASE_MS: f64 = 150.0;
const FONT: &str = "ui-sans-serif, system-ui, -apple-system, sans-serif";

/// The COCO labels, each with its index (`cocoClassIndex`), and the palette (`DETECTION_PALETTE`):
/// `native/defs/detection.json`, from the app's.
struct Defs {
    coco: HashMap<String, usize>,
    palette: Vec<String>,
}

fn defs() -> &'static Defs {
    static DEFS: OnceLock<Defs> = OnceLock::new();
    DEFS.get_or_init(|| {
        let j: serde_json::Value =
            serde_json::from_str(include_str!("../../../../defs/detection.json")).expect("detection.json");
        let strings = |k: &str| -> Vec<String> {
            j[k].as_array().expect(k).iter().map(|v| v.as_str().expect(k).to_owned()).collect()
        };
        // `new Map(labels.map((l, i) => [l, i]))`: a label twice keeps its last index.
        let coco = strings("coco").into_iter().enumerate().map(|(i, l)| (l, i)).collect();
        Defs { coco, palette: strings("palette") }
    })
}

/// `hashLabel(label)`: JavaScript's arithmetic, the shift on 32 bits.
fn hash_label(label: &str) -> f64 {
    let mut hash = 0.0;
    for c in label.encode_utf16() {
        hash = f64::from(c) + (f64::from(to_int32(hash).wrapping_shl(5)) - hash);
    }
    hash.abs()
}

/// `colorForLabel(label)`: a COCO class's colour by its index, any other label's by its hash.
fn color_for_label(label: &Value) -> Value {
    let d = defs();
    let idx = match label {
        Value::Str(s) => d.coco.get(s).map_or_else(|| hash_label(s), |i| *i as f64),
        _ => 0.0,
    };
    Value::from(d.palette[(idx % d.palette.len() as f64) as usize].as_str())
}

/// `textColorForHex(hex)`: black or white by the colour's YIQ luma, `#000` for one that isn't six
/// hex digits.
fn text_color_for_hex(hex: &Value) -> &'static str {
    let s = to_js_string(hex);
    let digits = s.strip_prefix('#').unwrap_or(&s);
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return "#000";
    }
    let c = |i: usize| f64::from(u8::from_str_radix(&digits[i..i + 2], 16).expect("hex digits"));
    let lum = (c(0) * 0.299 + c(2) * 0.587 + c(4) * 0.114) / 255.0;
    if lum > 0.6 { "#000000" } else { "#ffffff" }
}

/// A box as drawn: its label and score as answered, its corners as numbers.
#[derive(Clone)]
struct Boxed {
    label: Value,
    score: Value,
    xmin: f64,
    ymin: f64,
    xmax: f64,
    ymax: f64,
}

/// The boxes of an answer.
fn boxes(detections: &Value) -> Vec<Boxed> {
    let Value::Array(a) = detections else { return Vec::new() };
    a.iter()
        .map(|d| {
            let b = prop(d, "box");
            let n = |k: &str| to_number(&prop(&b, k));
            Boxed {
                label: prop(d, "label").into_owned(),
                score: prop(d, "score").into_owned(),
                xmin: n("xmin"),
                ymin: n("ymin"),
                xmax: n("xmax"),
                ymax: n("ymax"),
            }
        })
        .collect()
}

/// `easedBoxes(nodeId, current, now)`: each box eased out from the nearest box of its label in
/// `prev` over the 150 ms since `det_at`.
fn eased(prev: &[Boxed], det_at: f64, current: Vec<Boxed>, now: f64) -> Vec<Boxed> {
    let t = js_min(1.0, (now - det_at) / BOX_EASE_MS);
    if t >= 1.0 || prev.is_empty() {
        return current;
    }
    let centre = |d: &Boxed| ((d.xmin + d.xmax) / 2.0, (d.ymin + d.ymax) / 2.0);
    current
        .into_iter()
        .map(|d| {
            let (cx, cy) = centre(&d);
            let mut best: Option<&Boxed> = None;
            let mut best_d = f64::INFINITY;
            for p in prev {
                if !strict_eq(&p.label, &d.label) {
                    continue;
                }
                let (px, py) = centre(p);
                let dist = js_pow(px - cx, 2.0) + js_pow(py - cy, 2.0);
                if dist < best_d {
                    best_d = dist;
                    best = Some(p);
                }
            }
            let Some(b) = best else { return d };
            let e = t * (2.0 - t);
            let lerp = |a: f64, z: f64| a + (z - a) * e;
            Boxed {
                xmin: lerp(b.xmin, d.xmin),
                ymin: lerp(b.ymin, d.ymin),
                xmax: lerp(b.xmax, d.xmax),
                ymax: lerp(b.ymax, d.ymax),
                ..d
            }
        })
        .collect()
}

/// `nodeCache` for a live detector.
#[derive(Default)]
struct Cached {
    live: LiveCadence,
    last_frame: Option<f64>,
    loading: Option<bool>,
    /// The last answer, as the node hands it on (`[]` until one lands).
    detections: Option<Value>,
    top_label: Option<Value>,
    detect_ms: Option<f64>,
    load_pct: Option<f64>,
    prev_boxes: Vec<Boxed>,
    det_at: Option<f64>,
    detect_error: Option<String>,
}

/// `liveDetectState`: the canvas the picture and boxes are drawn on, and its texture. While
/// nothing is drawn over a texture from the first frame, the texture is that one (`copy`): what
/// the canvas would upload is it.
struct State {
    canvas: Option<Canvas2d>,
    texture: Value,
    copy: bool,
}

impl Default for State {
    fn default() -> Self {
        State { canvas: None, texture: Value::Null, copy: false }
    }
}

/// A detection asked: the node, and when (`startedAt`).
struct Asked {
    node: String,
    ticket: Ticket,
    started_at: f64,
}

/// The AI module's part the live detectors use (as [`AiModule`]'s Depth part, apart).
#[derive(Default)]
pub struct DetectModule {
    cache: HashMap<String, Cached>,
    pending: HashSet<String>,
    disposed: HashSet<String>,
    states: HashMap<String, State>,
    asked: Vec<Asked>,
    /// The YOLO detections a download's progress may be told to (each call's `onProgress`): those
    /// out, and the newest.
    progress_for: HashMap<Ticket, String>,
    newest_yolo: Option<Ticket>,
}

impl DetectModule {
    fn cached(&mut self, id: &str) -> &mut Cached {
        self.cache.entry(id.to_owned()).or_default()
    }

    /// `pendingOperations.has(id) || getCached(`${id}:loading`, false)`.
    fn loading(&self, id: &str) -> bool {
        self.pending.contains(id) || self.cache.get(id).and_then(|c| c.loading).unwrap_or(false)
    }

    /// The detections that landed (each operation's continuation, in the order asked), then the
    /// progress reported after them, as the browser runs them before the frame.
    fn settle(&mut self, net: &mut dyn Net, clock: &mut dyn Clock) {
        let mut waiting = Vec::new();
        for asked in std::mem::take(&mut self.asked) {
            let Some(answer) = net.ai_detect_answer(asked.ticket) else {
                waiting.push(asked);
                continue;
            };
            let id = asked.node;
            match answer {
                Ok(detections) => {
                    self.cached(&id).load_pct = Some(-1.0);
                    if !self.disposed.contains(&id) {
                        // Each `performance.now()` read as the answer lands, in the app's order.
                        let mut now = || net.ai_perf_between_frames().unwrap_or_else(|| clock.performance_now());
                        let c = self.cached(&id);
                        let old = c.detections.as_ref().map(boxes).unwrap_or_default();
                        let eased_at = now();
                        c.prev_boxes = eased(&c.prev_boxes, c.det_at.unwrap_or(0.0), old, eased_at);
                        c.det_at = Some(now());
                        let mut top: Option<&Value> = None;
                        if let Value::Array(a) = &detections {
                            for d in a.iter() {
                                if top.is_none_or(|b| js_gt(&prop(d, "score"), &prop(b, "score"))) {
                                    top = Some(d);
                                }
                            }
                        }
                        c.top_label = Some(match top.map(|t| prop(t, "label").into_owned()) {
                            Some(l) if !l.is_nullish() => l,
                            _ => Value::from(""),
                        });
                        c.detections = Some(detections);
                        c.detect_ms = Some(now() - asked.started_at);
                        let latency = now() - asked.started_at;
                        c.live.finished(latency);
                        c.loading = Some(false);
                        c.detect_error = None;
                    }
                }
                Err(message) => {
                    let c = self.cached(&id);
                    c.loading = Some(false);
                    c.load_pct = Some(-1.0);
                    c.detect_error = Some(message);
                }
            }
            self.pending.remove(&id);
        }
        self.asked = waiting;
        for (ticket, percent) in net.ai_detect_progress() {
            if let Some(id) = self.progress_for.get(&ticket).cloned() {
                self.cached(&id).load_pct = Some(percent);
            }
        }
        let (asked, newest) = (&self.asked, self.newest_yolo);
        self.progress_for.retain(|t, _| Some(*t) == newest || asked.iter().any(|a| a.ticket == *t));
    }

    /// `resetAINodeDisposal`.
    pub(crate) fn on_start(&mut self) {
        self.disposed.clear();
    }

    /// `disposeAllAINodes`: the nodes marked disposed, their canvases let go of, the cache and
    /// pending operations cleared.
    pub(crate) fn dispose_all(&mut self, net: &mut dyn Net) {
        self.disposed.extend(self.cache.keys().cloned());
        self.disposed.extend(self.pending.iter().cloned());
        for (_, state) in self.states.drain() {
            free(state, net);
        }
        self.cache.clear();
        self.pending.clear();
    }

    /// `gcAIState`: what removed nodes kept, and those nodes marked disposed.
    pub(crate) fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.cache.keys().chain(self.pending.iter()).filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            self.cache.remove(&id);
            self.pending.remove(&id);
            self.disposed.insert(id);
        }
        let dead: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in dead {
            if let Some(state) = self.states.remove(&id) {
                free(state, net);
            }
        }
    }
}

/// `disposeLiveDetectNode`: the canvas and its texture let go of.
fn free(state: State, net: &mut dyn Net) {
    if let (Some(canvas), Some(g)) = (state.canvas, net.gfx()) {
        canvas.free(g);
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Style {
    Box,
    Corners,
    Filled,
}

/// `overlayOptions(ctx, defaultInterval)`, as the drawing takes them.
struct Look {
    show_boxes: bool,
    show_labels: bool,
    box_color: Value,
    /// `lineWidth > 0 ? lineWidth : undefined`.
    line_width: Option<Value>,
    style: Style,
    uniform: bool,
}

impl Look {
    fn of(ctx: &Ctx<'_>) -> Look {
        let or = |id: &str, d: &str| match ctx.control(id) {
            v if v.truthy() => v.clone(),
            _ => Value::from(d),
        };
        let line_width = ctx.control_or("lineWidth", Value::Num(0.0));
        let style = match or("boxStyle", "box") {
            v if v.is_str("corners") => Style::Corners,
            v if v.is_str("filled") => Style::Filled,
            _ => Style::Box,
        };
        Look {
            show_boxes: ctx.control_or("showBoxes", Value::Bool(true)).truthy(),
            show_labels: ctx.control_or("showLabels", Value::Bool(true)).truthy(),
            box_color: or("boxColor", "#00ff00"),
            line_width: js_gt(&line_width, &Value::Num(0.0)).then_some(line_width),
            style,
            uniform: or("colorMode", "class").is_str("uniform"),
        }
    }
}

/// `roundRectPath(ctx, x, y, w, h, r)`: the radius kept within half of each side.
fn round_rect_path(c: &mut Canvas2d, x: f64, y: f64, w: f64, h: f64, r: f64) {
    let rr = js_max(0.0, js_min(js_min(r, w / 2.0), h / 2.0));
    c.op(Op::BeginPath);
    c.op(Op::RoundRect(x, y, w, h, rr));
}

/// `drawBoundingBox(ctx, box, width, height, label, confidence, { color, lineWidth, style })`
/// (utils/mediapipe-drawing.ts), at full opacity.
fn draw_box(c: &mut Canvas2d, g: &mut dyn Gfx, b: &Boxed, size: (f64, f64), look: &Look, color: &Value) {
    let (width, height) = size;
    let lw =
        look.line_width.clone().unwrap_or_else(|| Value::Num(js_max(2.0, js_round(((width + height) / 2.0) * 0.003))));
    let lw_n = to_number(&lw);
    // Through the 0–1 box the app passes.
    let x = (b.xmin / width) * width;
    let y = (b.ymin / height) * height;
    let w = ((b.xmax - b.xmin) / width) * width;
    let h = ((b.ymax - b.ymin) / height) * height;
    let radius = js_max(2.0, js_min(10.0, js_min(w, h) * 0.12));

    c.op(Op::Save);
    c.set(Prop::GlobalAlpha, Value::Num(1.0));
    c.set(Prop::StrokeStyle, color.clone());
    c.set(Prop::LineWidth, lw);
    c.set(Prop::LineJoin, "round");
    c.set(Prop::LineCap, "round");
    c.op(Op::SetLineDash(Vec::new()));
    if look.style == Style::Corners {
        // `drawCornerBrackets`: four L-shaped corners.
        let len = js_max(12.0, js_min(w, h) * 0.22);
        let l = js_min(js_min(len, w / 2.0), h / 2.0);
        let (x2, y2) = (x + w, y + h);
        c.op(Op::BeginPath);
        for [(ax, ay), (bx, by), (cx, cy)] in [
            [(x, y + l), (x, y), (x + l, y)],
            [(x2 - l, y), (x2, y), (x2, y + l)],
            [(x, y2 - l), (x, y2), (x + l, y2)],
            [(x2 - l, y2), (x2, y2), (x2, y2 - l)],
        ] {
            c.op(Op::MoveTo(ax, ay));
            c.op(Op::LineTo(bx, by));
            c.op(Op::LineTo(cx, cy));
        }
        c.op(Op::Stroke);
    } else {
        if look.style == Style::Filled {
            c.set(Prop::GlobalAlpha, Value::Num(0.18));
            c.set(Prop::FillStyle, color.clone());
            round_rect_path(c, x, y, w, h, radius);
            c.op(Op::Fill);
            c.set(Prop::GlobalAlpha, Value::Num(1.0));
        }
        round_rect_path(c, x, y, w, h, radius);
        c.op(Op::Stroke);
    }

    if look.show_labels && b.label.truthy() {
        let label = to_js_string(&b.label);
        let text = if matches!(b.score, Value::Undefined) {
            label
        } else {
            format!("{label} {}%", number_to_string(js_round(to_number(&b.score) * 100.0)))
        };
        let font_px = js_max(12.0, js_round(0.0175 * (width + height)));
        c.set(Prop::Font, format!("600 {}px {FONT}", number_to_string(font_px)));
        c.set(Prop::TextBaseline, "top");
        let pad = js_max(3.0, js_round(lw_n * 1.4));
        let tag_w = c.measure_text(g, &text) + pad * 2.0;
        let tag_h = font_px + pad * 2.0;
        // Above the box; inside its top where that would clip; kept within the sides.
        let mut lx = x - lw_n / 2.0;
        let mut ly = y - tag_h - lw_n / 2.0;
        if ly < 0.0 {
            ly = y + lw_n / 2.0;
        }
        if lx + tag_w > width {
            lx = width - tag_w;
        }
        if lx < 0.0 {
            lx = 0.0;
        }
        c.set(Prop::GlobalAlpha, Value::Num(0.92));
        c.set(Prop::FillStyle, color.clone());
        round_rect_path(c, lx, ly, tag_w, tag_h, js_min(4.0, radius));
        c.op(Op::Fill);
        c.set(Prop::GlobalAlpha, Value::Num(1.0));
        c.set(Prop::FillStyle, text_color_for_hex(color));
        c.op(Op::FillText(text, lx + pad, ly + pad));
    }
    c.op(Op::Restore);
}

/// What `drawDetectionHud` shows.
struct Hud {
    count: usize,
    top_label: Value,
    detect_ms: f64,
    loading: bool,
    load_pct: f64,
}

/// `drawDetectionHud(ctx, width, height, info)`: a pill at the top left with a status dot (amber
/// while loading) and the count, top label and time, or how far the model's download is.
fn draw_hud(c: &mut Canvas2d, g: &mut dyn Gfx, (width, height): (f64, f64), info: &Hud, accent: &Value) {
    let font_px = js_max(12.0, js_round(((width + height) / 2.0) * 0.022));
    let pad = js_round(font_px * 0.55);
    let mut parts = vec![format!("{} object{}", info.count, if info.count == 1 { "" } else { "s" })];
    if info.top_label.truthy() {
        parts.push(to_js_string(&info.top_label));
    }
    if info.detect_ms > 0.0 {
        parts.push(format!("{} ms", number_to_string(js_round(info.detect_ms))));
    }
    let pct = info.load_pct;
    let text = if info.loading && (0.0..100.0).contains(&pct) {
        format!("downloading model {}%", number_to_string(pct))
    } else {
        format!("{}{}", if info.loading { "loading…   ·   " } else { "" }, parts.join("   ·   "))
    };

    c.op(Op::Save);
    c.set(Prop::Font, format!("600 {}px {FONT}", number_to_string(font_px)));
    c.set(Prop::TextBaseline, "middle");
    let margin = js_round(font_px * 0.5);
    let dot = js_round(font_px * 0.42);
    let tw = c.measure_text(g, &text);
    let bar_h = font_px + pad * 2.0;
    let bar_w = pad + dot + pad * 0.6 + tw + pad;
    c.set(Prop::FillStyle, "rgba(0, 0, 0, 0.6)");
    round_rect_path(c, margin, margin, bar_w, bar_h, js_min(bar_h / 2.0, 10.0));
    c.op(Op::Fill);
    c.set(Prop::FillStyle, if info.loading { Value::from("#ffd93d") } else { accent.clone() });
    c.op(Op::BeginPath);
    c.op(Op::Arc(margin + pad + dot / 2.0, margin + bar_h / 2.0, dot / 2.0, 0.0, PI * 2.0));
    c.op(Op::Fill);
    c.set(Prop::FillStyle, "#f5f5f5");
    c.op(Op::FillText(text, margin + pad + dot + pad * 0.6, margin + bar_h / 2.0 + 0.5));
    c.op(Op::Restore);
}

/// `runLiveDetection(ctx, detect, opts)`: `kind`'s detector of `model`, with the threshold and IoU
/// as the node passes them on.
fn run_live(
    ctx: &mut Ctx<'_>,
    kind: Detector,
    model: &Value,
    threshold: &Value,
    iou: &Value,
    interval: f64,
) -> Outputs {
    let id = ctx.node_id.to_owned();
    let source = ctx.input("source").clone();
    let trigger = ctx.input("trigger").clone();
    let interval = ctx.control_or("interval", Value::Num(interval));
    let look = Look::of(ctx);
    let (frame, dt) = (ctx.frame_count, ctx.delta_time);
    let (module, net, clock) = ctx.shared_net::<AiModule>();
    let (Some(net), Some(clock)) = (net, clock) else { return Outputs::new() };
    let m = &mut module.detect;
    // What landed since: each operation's continuation, before any node reads the cache.
    m.settle(net, &mut *clock);

    let cached = m.cache.get(&id);
    let detections = cached.and_then(|c| c.detections.clone()).unwrap_or_else(|| Value::array(Vec::new()));
    let count = match &detections {
        Value::Array(a) => a.len(),
        _ => 0,
    };
    let top_label = cached.and_then(|c| c.top_label.clone()).unwrap_or_else(|| Value::from(""));
    let detect_error = cached.and_then(|c| c.detect_error.clone()).unwrap_or_default();
    let loading = m.loading(&id);

    let picture = if supported(&source) { read_back(net, &source) } else { None };
    m.states.entry(id.clone()).or_default();
    let mut out = Outputs::new();
    out.insert("detections".into(), detections.clone());
    out.insert("count".into(), Value::Num(count as f64));
    out.insert("topLabel".into(), top_label.clone());

    let Some(Read { image, width, height, pixels }) = picture else {
        // Nothing to read this frame: what was last shown.
        out.insert("texture".into(), m.states[&id].texture.clone());
        out.insert("loading".into(), Value::Bool(loading));
        out.insert("error".into(), Value::from(detect_error.as_str()));
        if source.truthy() {
            out.insert("_error".into(), Value::from(UNSUPPORTED));
        }
        return out;
    };
    let (w, h) = (f64::from(width), f64::from(height));

    // Due on the interval, or every frame the trigger is held.
    let last_frame = m.cache.get(&id).and_then(|c| c.last_frame).unwrap_or(-1.0);
    let due = has_trigger_value(&trigger) || last_frame < 0.0 || frame - last_frame >= to_number(&interval);

    // Detect Objects (Live)'s model: asked for while it isn't loaded, the picture passing through.
    let mut gated = false;
    let mut gated_error = "";
    if kind == Detector::Objects {
        let name = to_js_string(model);
        match net.ai_model(TASK, &name) {
            AiModel::Loaded => net.ai_model_need(&id, None),
            state => {
                net.ai_model_need(&id, Some((TASK, &name)));
                gated = true;
                gated_error = if state == AiModel::Loading { "" } else { NOT_LOADED };
            }
        }
    }

    if !gated && !m.pending.contains(&id) && {
        let now = clock.performance_now();
        m.cached(&id).live.due(due, dt, now)
    } {
        let c = m.cached(&id);
        c.last_frame = Some(frame);
        c.live.started(clock.performance_now());
        c.loading = Some(true);
        let started_at = clock.performance_now();
        let ask = DetectAsk { detector: kind, image: &image, width, height, model, threshold, iou };
        let ticket = net.ai_detect(&ask);
        m.asked.push(Asked { node: id.clone(), ticket, started_at });
        m.pending.insert(id.clone());
        if kind == Detector::Yolo {
            m.progress_for.insert(ticket, id.clone());
            m.newest_yolo = Some(ticket);
        }
    }

    // The picture and the last boxes drawn every frame, so the output stays live between runs.
    let drawn = if look.show_boxes {
        let c = &m.cache.get(&id);
        let prev = c.map_or(&[][..], |c| &c.prev_boxes[..]);
        let det_at = c.and_then(|c| c.det_at).unwrap_or(0.0);
        eased(prev, det_at, boxes(&detections), clock.performance_now())
    } else {
        Vec::new()
    };
    let hud = Hud {
        count,
        top_label: top_label.clone(),
        detect_ms: m.cache.get(&id).and_then(|c| c.detect_ms).unwrap_or(0.0),
        loading: m.loading(&id),
        load_pct: m.cache.get(&id).and_then(|c| c.load_pct).unwrap_or(-1.0),
    };
    // A texture with nothing drawn over it from the first frame on is passed on (the recorder's
    // canvas holds it, as a native node does). One drawn over after: the canvas's texture, where
    // the recorder's stays that one (a texture that no longer names anything), and a canvas
    // texture that then shows the texture alone is uploaded where the recorder's skips it; no
    // story or flow does either.
    let state = m.states.get_mut(&id).expect("made above");
    let bare = pixels.is_none() && drawn.is_empty() && !look.show_labels;
    if bare && (state.copy || matches!(state.texture, Value::Null)) {
        state.copy = true;
        state.texture = image.clone();
    } else if let Some(g) = net.gfx() {
        state.copy = false;
        if state.canvas.is_none() {
            state.canvas = Canvas2d::new(g, "");
        }
        if let Some(c) = state.canvas.as_mut() {
            c.set_width(w);
            c.set_height(h);
            c.op(match pixels {
                Some(p) => Op::PutImageData(Arc::new(p), 0.0, 0.0),
                None => Op::PutTexture(image.clone(), 0.0, 0.0),
            });
            for b in &drawn {
                let color = if look.uniform { look.box_color.clone() } else { color_for_label(&b.label) };
                draw_box(c, g, b, (w, h), &look, &color);
            }
            if look.show_labels {
                draw_hud(c, g, (w, h), &hud, &look.box_color);
            }
            if let Some(t) = c.publish(g) {
                state.texture = t;
            }
        }
    }

    out.insert("texture".into(), m.states[&id].texture.clone());
    out.insert("loading".into(), Value::Bool(m.loading(&id) || (gated && gated_error.is_empty())));
    out.insert("error".into(), Value::from(if gated_error.is_empty() { detect_error.as_str() } else { gated_error }));
    out
}

/// YOLO Detect: a raw YOLO ONNX model (`modelUrl`, YOLOv10s by default), downloaded on the first
/// detection.
#[derive(Default)]
pub struct ObjectDetectionYolo;

impl Node for ObjectDetectionYolo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let model = match ctx.control("modelUrl") {
            v if v.truthy() => v.clone(),
            _ => Value::from(DEFAULT_YOLO_URL),
        };
        let threshold = ctx.control_or("threshold", Value::Num(0.25));
        let iou = ctx.control_or("iou", Value::Num(0.45));
        if ctx.net().is_none() {
            return Err(NodeError::new("object-detection-yolo runs with a host"));
        }
        Ok(run_live(ctx, Detector::Yolo, &model, &threshold, &iou, 30.0))
    }
}

/// Detect Objects (Live): the transformers pipeline of a catalog model (YOLOS Tiny by default).
#[derive(Default)]
pub struct ObjectDetectionLive;

impl Node for ObjectDetectionLive {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let model = match ctx.control("model") {
            v if v.truthy() => v.clone(),
            _ => Value::from(LIVE_MODEL),
        };
        let threshold = ctx.control_or("threshold", Value::Num(0.5));
        if ctx.net().is_none() {
            return Err(NodeError::new("object-detection-live runs with a host"));
        }
        Ok(run_live(ctx, Detector::Objects, &model, &threshold, &Value::Undefined, 20.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_colour_as_the_app_colours_them() {
        // COCO's index: person 0, cup 41; anything else its hash.
        assert_eq!(color_for_label(&"person".into()), Value::from("#042AFF"));
        assert_eq!(color_for_label(&"cup".into()), Value::from("#0BDBEB"));
        assert_eq!(hash_label(""), 0.0);
        // Node's hashes: past 2^31, so the next shift wraps.
        assert_eq!(hash_label("not-coco"), 2_765_098_862.0);
        assert_eq!(hash_label("a quite long label that wraps"), 3_507_125_143.0);
        assert_eq!(color_for_label(&Value::Num(5.0)), Value::from("#042AFF"));
    }

    #[test]
    fn text_is_black_on_light_boxes() {
        assert_eq!(text_color_for_hex(&"#0BDBEB".into()), "#000000");
        assert_eq!(text_color_for_hex(&"042AFF".into()), "#ffffff");
        assert_eq!(text_color_for_hex(&"tomato".into()), "#000");
        assert_eq!(text_color_for_hex(&"#fff".into()), "#000");
    }
}
