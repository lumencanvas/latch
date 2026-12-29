//! Webcam Snapshot (`registry/visual/webcam-snapshot/node.ts`, `initWebcamSnapshot` in
//! `registry/visual/shared.ts`): a camera of its own, and stills of it on a trigger's rising
//! edges, at most one per 100 ms. A still is the camera's `<video>` drawn on the node's canvas
//! (mirrored or not), read back and uploaded. A failed ask isn't made again until the device or
//! the resolution changes.

use latch_core::canvas::{Canvas2d, ImageData, Op};
use latch_core::net::{Camera, CameraAsk, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::trigger::is_high;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Value, object, strict_eq};

pub const NODES: &[Ported] = &[Ported::new::<WebcamSnapshot>("webcam-snapshot")];

/// How long after a still the next may be taken (ms).
const DEBOUNCE_MS: f64 = 100.0;

/// `webcamSnapshotState`'s entry: the stream (while it runs), the canvas and its texture, the
/// last still, and the request it was made for.
struct State {
    camera: Option<Camera>,
    /// The ask still out (the browser's prompt is up).
    asking: Option<Ticket>,
    canvas: Option<Canvas2d>,
    texture: Option<Value>,
    image: Option<ImageData>,
    last_capture: f64,
    pending: bool,
    /// `deviceId ?? null`.
    device: Value,
    resolution: Value,
    initialized: bool,
    failed: bool,
}

impl State {
    fn let_go(&mut self, net: &mut dyn Net) {
        if let Some(c) = self.camera.take() {
            net.camera_close(c.n);
        }
        if let Some(ticket) = self.asking.take() {
            net.camera_forget(ticket);
        }
    }
}

#[derive(Default)]
pub struct WebcamSnapshot {
    state: Option<State>,
}

/// `resolutionPresets[resolution] ?? resolutionPresets['720p']`: a name on Object's prototype
/// gives a member with no `width` (undefined).
fn preset(resolution: &Value) -> (Value, Value) {
    let size = |w: f64, h: f64| (Value::Num(w), Value::Num(h));
    match to_js_string(resolution).as_str() {
        "480p" => size(640.0, 480.0),
        "1080p" => size(1920.0, 1080.0),
        key if object::inherited(key).is_some() => (Value::Undefined, Value::Undefined),
        _ => size(1280.0, 720.0),
    }
}

/// `v ?? ''`.
fn or_empty(v: &Value) -> Value {
    match v {
        Value::Undefined | Value::Null => Value::from(""),
        v => v.clone(),
    }
}

fn nullish_to_null(v: &Value) -> Value {
    match v {
        Value::Undefined => Value::Null,
        v => v.clone(),
    }
}

impl WebcamSnapshot {
    /// `initWebcamSnapshot(nodeId, deviceId, resolution)`.
    fn init(&mut self, ctx: &mut Ctx<'_>, device: &Value, resolution: &Value) {
        if let Some(s) = &self.state
            && s.failed
            && strict_eq(&or_empty(&s.device), &or_empty(device))
            && strict_eq(&s.resolution, resolution)
        {
            return;
        }
        // Asked already for this device and size: has the person answered?
        let same = |s: &State| strict_eq(&s.device, &nullish_to_null(device)) && strict_eq(&s.resolution, resolution);
        if self.state.as_ref().is_some_and(|s| s.asking.is_some() && same(s)) {
            self.opened(ctx, resolution);
            return;
        }
        let needs = match &self.state {
            None => true,
            Some(s) => !s.initialized || !strict_eq(&s.device, device) || !strict_eq(&s.resolution, resolution),
        };
        if !needs && self.state.as_ref().is_some_and(|s| s.camera.is_some()) {
            return;
        }
        // The old stream's tracks stopped, or the ask for it let go.
        if let (Some(s), Some(net)) = (self.state.as_mut(), ctx.net()) {
            s.let_go(net);
        }
        if self.state.is_none() {
            let owner = ctx.node_id.to_owned();
            let canvas = ctx.net().and_then(|n| n.gfx()).and_then(|g| Canvas2d::new(g, &owner));
            self.state = Some(State {
                camera: None,
                asking: None,
                canvas,
                texture: None,
                image: None,
                last_capture: 0.0,
                pending: false,
                device: nullish_to_null(device),
                resolution: resolution.clone(),
                initialized: false,
                failed: false,
            });
        }
        let (width, height) = preset(resolution);
        // 'default' is the select's "Default Camera": no device asked for.
        let chosen = device.truthy() && !strict_eq(device, &Value::from("default"));
        let ask = CameraAsk {
            width: nullish_to_null(&width),
            height: nullish_to_null(&height),
            device: if chosen { device.clone() } else { Value::Null },
            exact: chosen,
        };
        let s = self.state.as_mut().expect("made above");
        s.device = nullish_to_null(device);
        s.resolution = resolution.clone();
        s.initialized = false;
        s.asking = ctx.net().map(|net| net.camera_open(&ask));
        s.failed = s.asking.is_none();
        self.opened(ctx, resolution);
    }

    /// The camera asked for, once the person has answered.
    fn opened(&mut self, ctx: &mut Ctx<'_>, resolution: &Value) {
        let Some(s) = self.state.as_mut() else { return };
        let (Some(ticket), Some(net)) = (s.asking, ctx.net()) else { return };
        let Some(opened) = net.camera_opened(ticket) else { return };
        s.asking = None;
        s.failed = opened.is_err();
        if let Ok(c) = opened {
            s.camera = Some(c);
            let (width, height) = preset(resolution);
            // `videoWidth || res.width`.
            let side = |v: u32, or: &Value| if v > 0 { f64::from(v) } else { to_number(or) };
            if let Some(canvas) = s.canvas.as_mut() {
                canvas.set_width(side(c.width, &width));
                canvas.set_height(side(c.height, &height));
            }
            s.initialized = true;
        }
    }
}

impl Node for WebcamSnapshot {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        let device = ctx.control("device").clone();
        let resolution = match ctx.control("resolution") {
            Value::Undefined | Value::Null => Value::from("720p"),
            v => v.clone(),
        };
        let mirror = ctx.control("mirror").truthy();

        // A non-empty string counts as high too; the edge is taken before anything waits.
        let high = matches!(&trigger, Value::Str(s) if !s.is_empty()) || is_high(&trigger);
        let edge = ctx.rising_edge("trigger", &Value::Bool(high));

        self.init(ctx, &device, &resolution);

        let s = self.state.as_mut().expect("made by init");
        if edge {
            s.pending = true;
        }
        let (Some(camera), Some(_)) = (s.camera.filter(|_| s.initialized), s.canvas.as_ref()) else {
            let mut out = Outputs::new();
            out.insert("texture".into(), Value::Null);
            out.insert("imageData".into(), Value::Null);
            out.insert("width".into(), Value::Num(0.0));
            out.insert("height".into(), Value::Num(0.0));
            out.insert("captured".into(), Value::Bool(false));
            // While the person is asked, nothing is wrong yet.
            if s.asking.is_none() {
                out.insert("_error".into(), "Webcam not initialized".into());
            }
            return Ok(out);
        };

        let mut captured = false;
        // `videoWidth` is 0 until the stream paints.
        let camera = if s.pending { ctx.net().map_or(camera, |n| camera.now(n)) } else { camera };
        if s.pending && camera.width > 0 {
            let now = ctx.date_now();
            if now - s.last_capture > DEBOUNCE_MS
                && let Some(g) = ctx.net().and_then(|n| n.gfx())
                && let Some(canvas) = s.canvas.as_mut()
            {
                canvas.set_width(f64::from(camera.width));
                canvas.set_height(f64::from(camera.height));
                let (w, h) = (f64::from(canvas.width()), f64::from(canvas.height()));
                if mirror {
                    canvas.op(Op::Save);
                    canvas.op(Op::Scale(-1.0, 1.0));
                    canvas.op(Op::DrawImageAt(camera.video(), -w, 0.0));
                    canvas.op(Op::Restore);
                } else {
                    canvas.op(Op::DrawImageAt(camera.video(), 0.0, 0.0));
                }
                s.image = Some(canvas.get_image_data(g, 0.0, 0.0, w, h).map_err(NodeError::new)?);
                if let Some(t) = canvas.publish(g) {
                    s.texture = Some(t);
                }
                s.last_capture = now;
                s.pending = false;
                captured = true;
            }
        }

        let canvas = s.canvas.as_ref().expect("checked above");
        let mut out = Outputs::new();
        out.insert("texture".into(), s.texture.clone().unwrap_or(Value::Null));
        let image = s.image.as_ref().map_or(Value::Null, |d| Value::Opaque(format!("handle:image-data#{}", d.id)));
        out.insert("imageData".into(), image);
        out.insert("width".into(), Value::Num(canvas.width().into()));
        out.insert("height".into(), Value::Num(canvas.height().into()));
        out.insert("captured".into(), Value::Bool(captured));
        Ok(out)
    }

    /// `disposeWebcamSnapshotNode`: the stream stopped, the texture freed, the state gone.
    fn dispose(&mut self, net: &mut dyn Net) {
        let Some(mut s) = self.state.take() else { return };
        s.let_go(net);
        if let (Some(c), Some(g)) = (s.canvas.take(), net.gfx()) {
            c.free(g);
        }
    }
}
