//! The OpenCV nodes: src/renderer/registry/opencv/, their executors in
//! packages/engine-ts/src/executors/opencv.ts (`runCvNode`).
//!
//! Each frame a node serves what it last got, and sends the worker a new frame when one is due:
//! the source read back (at most 1280 a side), the op and its params, through the host's OpenCV
//! service ([`Net::cv_process`]). Its answer lands before a later frame, as the executor's promise
//! settles between frames; the picture becomes the node's texture and the op's outputs its own.
//! The ops themselves are the host's (native/crates/latch-cv ports them from OpenCV).

use std::marker::PhantomData;

use latch_core::gfx::texture_name;
use latch_core::net::{CvAnswer, CvStatus, Net, Ticket, image_data_number};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_round, to_number};
use latch_value::{Map, Value};

pub const NODES: &[Ported] = &[
    Ported::new::<Cv<Grayscale>>("cv-grayscale"),
    Ported::new::<Cv<Canny>>("cv-canny"),
    Ported::new::<Cv<Blur>>("cv-blur"),
    Ported::new::<Cv<Morphology>>("cv-morphology"),
    Ported::new::<Cv<Threshold>>("cv-threshold"),
    Ported::new::<Cv<Contours>>("cv-contours"),
    Ported::new::<Cv<BackgroundSubtraction>>("cv-background-subtraction"),
    Ported::new::<Cv<Corners>>("cv-corners"),
    Ported::new::<Cv<OpticalFlow>>("cv-optical-flow"),
];

/// `CV_MAX_DIM`.
const CV_MAX_DIM: f64 = 1280.0;

/// One node's op: its name for the worker, its params from the controls, and its outputs
/// (`CvNodeSpec`).
pub trait CvOp: Default + Send + 'static {
    const OP: &'static str;
    /// `emitDimensions`: `width` and `height` of the held canvas.
    const DIMS: bool;
    /// `extras`: an output of the op's, with its value before one lands.
    fn extras() -> Vec<(&'static str, Value)> {
        Vec::new()
    }
    fn params(ctx: &Ctx<'_>) -> Map;
}

/// `(ctx.controls.get(id) as number) ?? fallback`, as JavaScript's arithmetic then takes it.
fn num(ctx: &Ctx<'_>, id: &str, fallback: f64) -> f64 {
    to_number(&ctx.control_or(id, Value::Num(fallback)))
}

/// `oddKernel(value, min)`.
fn odd_kernel(value: f64, min: f64) -> f64 {
    let mut k = js_max(min, js_round(value));
    if k % 2.0 == 0.0 {
        k += 1.0;
    }
    k
}

fn params(pairs: Vec<(&str, Value)>) -> Map {
    pairs.into_iter().map(|(k, v)| (k.into(), v)).collect()
}

macro_rules! op {
    ($name:ident) => {
        #[derive(Default)]
        pub struct $name;
    };
}
op!(Grayscale);
op!(Canny);
op!(Threshold);
op!(Blur);
op!(Morphology);
op!(Contours);
op!(Corners);
op!(OpticalFlow);
op!(BackgroundSubtraction);

impl CvOp for Grayscale {
    const OP: &'static str = "grayscale";
    const DIMS: bool = true;
    fn params(_: &Ctx<'_>) -> Map {
        Map::new()
    }
}

impl CvOp for Canny {
    const OP: &'static str = "canny";
    const DIMS: bool = true;
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("lowThreshold", ctx.control_or("lowThreshold", Value::Num(50.0))),
            ("highThreshold", ctx.control_or("highThreshold", Value::Num(150.0))),
        ])
    }
}

impl CvOp for Threshold {
    const OP: &'static str = "threshold";
    const DIMS: bool = true;
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("mode", ctx.control_or("mode", Value::from("binary"))),
            ("threshold", ctx.control_or("threshold", Value::Num(127.0))),
            ("invert", ctx.control_or("invert", Value::Bool(false))),
            ("blockSize", Value::Num(odd_kernel(num(ctx, "blockSize", 11.0), 3.0))),
            ("c", ctx.control_or("c", Value::Num(2.0))),
        ])
    }
}

impl CvOp for Blur {
    const OP: &'static str = "blur";
    const DIMS: bool = true;
    fn params(ctx: &Ctx<'_>) -> Map {
        let mode = ctx.control_or("mode", Value::from("gaussian"));
        let raw = num(ctx, "kernel", 5.0);
        // medianBlur asserts ksize > 1: a median kernel at least 3.
        let kernel = if mode == Value::from("median") { odd_kernel(raw, 3.0) } else { odd_kernel(raw, 1.0) };
        params(vec![("mode", mode), ("kernel", Value::Num(kernel))])
    }
}

impl CvOp for Morphology {
    const OP: &'static str = "morphology";
    const DIMS: bool = true;
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("operation", ctx.control_or("operation", Value::from("dilate"))),
            ("kernel", Value::Num(odd_kernel(num(ctx, "kernel", 3.0), 1.0))),
            ("iterations", Value::Num(js_max(1.0, js_round(num(ctx, "iterations", 1.0))))),
        ])
    }
}

/// `(ctx.controls.get(id) as string) || fallback`.
fn color(ctx: &Ctx<'_>, fallback: &str) -> Value {
    let v = ctx.control("color").clone();
    if v.truthy() { v } else { Value::from(fallback) }
}

impl CvOp for Contours {
    const OP: &'static str = "contours";
    const DIMS: bool = false;
    fn extras() -> Vec<(&'static str, Value)> {
        vec![("contours", Value::array(Vec::new())), ("count", Value::Num(0.0))]
    }
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("threshold", ctx.control_or("threshold", Value::Num(127.0))),
            ("minArea", ctx.control_or("minArea", Value::Num(100.0))),
            ("lineWidth", Value::Num(js_max(1.0, js_round(num(ctx, "lineWidth", 2.0))))),
            ("color", color(ctx, "#00ff00")),
        ])
    }
}

impl CvOp for Corners {
    const OP: &'static str = "corners";
    const DIMS: bool = false;
    fn extras() -> Vec<(&'static str, Value)> {
        vec![("count", Value::Num(0.0))]
    }
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("maxCorners", Value::Num(js_max(1.0, js_round(num(ctx, "maxCorners", 100.0))))),
            ("quality", Value::Num(js_min(1.0, js_max(0.001, num(ctx, "quality", 0.01))))),
            ("minDistance", Value::Num(js_max(1.0, num(ctx, "minDistance", 10.0)))),
            ("radius", Value::Num(js_max(1.0, js_round(num(ctx, "radius", 4.0))))),
            ("color", color(ctx, "#ff3030")),
        ])
    }
}

impl CvOp for OpticalFlow {
    const OP: &'static str = "optical-flow";
    const DIMS: bool = false;
    fn extras() -> Vec<(&'static str, Value)> {
        vec![("motion", Value::Num(0.0))]
    }
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("winSize", Value::Num(js_max(3.0, js_round(num(ctx, "winSize", 15.0))))),
            ("levels", Value::Num(js_max(1.0, js_round(num(ctx, "levels", 3.0))))),
        ])
    }
}

impl CvOp for BackgroundSubtraction {
    const OP: &'static str = "background-subtraction";
    const DIMS: bool = false;
    fn extras() -> Vec<(&'static str, Value)> {
        vec![("foreground", Value::Num(0.0))]
    }
    fn params(ctx: &Ctx<'_>) -> Map {
        params(vec![
            ("history", Value::Num(js_max(1.0, js_round(num(ctx, "history", 500.0))))),
            ("varThreshold", ctx.control_or("varThreshold", Value::Num(16.0))),
            ("detectShadows", ctx.control_or("detectShadows", Value::Bool(true))),
        ])
    }
}

/// `OpenCVState`: the held canvas's size, its texture once an answer landed, the frame the last
/// op was sent, and the outputs cached from answers (`_error` among them).
struct State {
    canvas: (f64, f64),
    texture: Value,
    last_frame: f64,
    outputs: Map,
}

impl State {
    fn new() -> State {
        // A new canvas is 300 × 150.
        State { canvas: (300.0, 150.0), texture: Value::Null, last_frame: -1.0, outputs: Map::new() }
    }
}

/// The OpenCV service's frame start, for the host: answers land as each frame begins.
#[derive(Default)]
struct CvFrames;

impl Shared for CvFrames {
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        net.cv_frame_start();
    }
}

#[derive(Default)]
pub struct Cv<K: CvOp> {
    id: String,
    state: Option<State>,
    /// `pendingOperations`: the op in flight.
    pending: Option<Ticket>,
    op: PhantomData<K>,
}

/// `fitDims(w, h)`.
fn fit_dims(w: f64, h: f64) -> (f64, f64) {
    let m = js_max(w, h);
    if m <= CV_MAX_DIM || m <= 0.0 {
        return (js_max(1.0, w), js_max(1.0, h));
    }
    let s = CV_MAX_DIM / m;
    (js_max(1.0, js_round(w * s)), js_max(1.0, js_round(h * s)))
}

/// What there is to read a source at (`sourceToImageData`).
enum Source {
    Size(f64, f64),
    /// A video with no frame yet.
    Empty,
    Unsupported,
}

/// A texture (`image.width || 512` a side), a `<video>` or a canvas read.
fn source_size(net: &mut dyn Net, source: &Value) -> Source {
    let or = |s: f64, fallback: f64| if s == 0.0 || s.is_nan() { fallback } else { s };
    if let Some((w, h)) = net.video_size(source) {
        return Source::Size(or(w, 640.0), or(h, 480.0));
    }
    if texture_name(source).is_some() {
        let Some(g) = net.gfx() else { return Source::Unsupported };
        let (w, h) = g.texture_size(source).unwrap_or((0.0, 0.0));
        let video = g.texture_video(source);
        if video.is_some_and(|v| net.video_size(&v).is_some_and(|(w, _)| w == 0.0)) {
            return Source::Empty;
        }
        return Source::Size(or(w, 512.0), or(h, 512.0));
    }
    let read = image_data_number(source).and_then(|n| net.gfx()?.image_data(n));
    read.map_or(Source::Unsupported, |d| Source::Size(d.width.into(), d.height.into()))
}

impl<K: CvOp> Cv<K> {
    /// `serve(loading)`.
    fn serve(&self, loading: bool) -> Outputs {
        let state = self.state.as_ref().expect("the node's state");
        let mut out = Outputs::new();
        out.insert("texture".into(), state.texture.clone());
        if K::DIMS {
            out.insert("width".into(), Value::Num(state.canvas.0));
            out.insert("height".into(), Value::Num(state.canvas.1));
        }
        for (k, fallback) in K::extras() {
            let v = state.outputs.get(k).filter(|v| !v.is_nullish()).cloned().unwrap_or(fallback);
            out.insert(k.into(), v);
        }
        if let Some(err) = state.outputs.get("_error").filter(|e| e.truthy()) {
            out.insert("_error".into(), err.clone());
        }
        out.insert("loading".into(), Value::Bool(loading));
        out
    }

    /// The executor's continuation: an answer landed.
    fn landed(&mut self, answer: Result<CvAnswer, String>) {
        let state = self.state.as_mut().expect("the node's state");
        match answer {
            Ok(a) => {
                state.canvas = (a.width, a.height);
                state.texture = a.texture;
                let had_error = a.extra.contains_key("_error");
                for (k, v) in a.extra {
                    state.outputs.insert(k, v);
                }
                if !had_error {
                    state.outputs.shift_remove("_error");
                }
            }
            Err(e) => {
                state.outputs.insert("_error".into(), Value::from(format!("OpenCV op failed: {e}")));
            }
        }
    }
}

impl<K: CvOp> Node for Cv<K> {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<CvFrames>();
        self.id = ctx.node_id.to_owned();
        let source = ctx.input("source").clone();
        let interval = ctx.control_or("interval", Value::Num(2.0));
        let params = Value::object(K::params(ctx));
        let frame = ctx.frame_count;
        if self.state.is_none() {
            self.state = Some(State::new());
        }
        let Some(net) = ctx.net() else {
            let mut out = self.serve(false);
            out.insert("_error".into(), Value::from("OpenCV failed to load: OpenCV isn't in this build"));
            return Ok(out);
        };
        // What landed before this frame.
        if let Some(t) = self.pending
            && let Some(answer) = net.cv_answer(t)
        {
            self.pending = None;
            self.landed(answer);
        }
        match net.cv_status() {
            CvStatus::Ready => {}
            CvStatus::Failed(e) => {
                let mut out = self.serve(false);
                out.insert("_error".into(), Value::from(format!("OpenCV failed to load: {e}")));
                return Ok(out);
            }
            CvStatus::Unloaded | CvStatus::Loading => {
                net.cv_load();
                return Ok(self.serve(true));
            }
        }
        let (w, h) = match source_size(net, &source) {
            Source::Size(w, h) => fit_dims(w, h),
            // A camera still starting keeps the held picture.
            Source::Empty => return Ok(self.serve(false)),
            Source::Unsupported => {
                let mut out = self.serve(false);
                if source.truthy() {
                    out.insert("_error".into(), Value::from("Unsupported source. Connect a texture or video feed."));
                }
                return Ok(out);
            }
        };
        let state = self.state.as_mut().expect("the node's state");
        let since = frame - state.last_frame;
        let due = state.last_frame < 0.0 || since >= to_number(&interval);
        if due && self.pending.is_none() {
            state.last_frame = frame;
            self.pending = Some(net.cv_process(&self.id, K::OP, &params, &source, w as u32, h as u32));
        }
        Ok(self.serve(self.pending.is_some()))
    }

    /// `disposeOpenCVNode`: the held state and the op in flight let go (an answer that lands after
    /// is dropped), and the worker's own for the node.
    fn dispose(&mut self, net: &mut dyn Net) {
        self.state = None;
        self.pending = None;
        if !self.id.is_empty() {
            net.cv_dispose(&self.id);
        }
    }
}
