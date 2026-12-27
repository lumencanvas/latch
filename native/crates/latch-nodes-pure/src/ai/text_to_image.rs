//! registry/ai/text-to-image (Text to Image): a prompt becomes a picture, made by the AI worker
//! (`generateImage`, Janus-Pro: [`Net::ai_infer`], its progress through
//! [`Net::ai_infer_progress`]). Generate (a rise or the button) starts one while none is being
//! made; the last picture stays on the output while the next is made, and Done is true the frame
//! it lands. The picture is put on the node's canvas, which is uploaded: the texture, and the
//! preview (`_display`, the canvas: natively the same surface).
//!
//! The model is never loaded here: one that isn't is asked for ([`Net::ai_model_need`]) and is
//! the error (none while it downloads). Stop and deletion let the canvas go; a picture still
//! being made then is dropped as it lands (`gen`).

use super::depth::clamped;
use latch_core::canvas::{CanvasId, ImageData, Op};
use latch_core::net::{AiModel, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_trim, to_js_string, to_number};
use std::collections::HashMap;
use std::sync::Arc;

pub const NODES: &[Ported] =
    &[Ported::new::<TextToImage>("text-to-image").faked_tests("they mock the AI service and the renderer")];

const TASK: &str = "text-to-image";
/// The catalog's default (`getDefaultModel('text-to-image')`).
pub const DEFAULT_MODEL: &str = "onnx-community/Janus-Pro-1B-ONNX";
const NOT_LOADED: &str = "Model not loaded. Open AI Model Manager to load.";

/// `ImageState`.
struct Picture {
    canvas: Option<CanvasId>,
    texture: Value,
    pressed: bool,
    /// The picture being made (`busy`).
    making: Option<Ticket>,
    /// The newest asked, whose callback reports progress (it may report after landing).
    reporting: Option<Ticket>,
    error: String,
    ready: bool,
    /// 0–1 through the picture being made.
    progress: f64,
}

impl Picture {
    fn new() -> Self {
        Picture {
            canvas: None,
            texture: Value::Null,
            pressed: false,
            making: None,
            reporting: None,
            error: String::new(),
            ready: false,
            progress: 0.0,
        }
    }

    /// What landed since the node last ran (the promise's `then`/`catch`, then `finally`), then
    /// what the newest picture reported after (`onProgress`).
    fn settle(&mut self, net: &mut dyn Net) {
        if let Some(t) = self.making
            && let Some(answer) = net.ai_infer_answer(t)
        {
            match answer.and_then(|a| picture_of(&a)) {
                Ok(p) => {
                    self.paint(net, p);
                    self.ready = true;
                    self.progress = 1.0;
                }
                Err(message) => self.error = message,
            }
            self.making = None;
        }
        if let Some(t) = self.reporting
            && let Some(p) = net.ai_infer_progress(t)
        {
            self.progress = (p / 100.0).min(1.0);
        }
    }

    /// The picture put on the node's canvas (sized to it), and the canvas uploaded: its texture
    /// made the first time (`createTexture(canvas)`, unnamed), uploaded again after.
    fn paint(&mut self, net: &mut dyn Net, p: ImageData) {
        let Some(g) = net.gfx() else { return };
        let canvas = match self.canvas {
            Some(c) => c,
            None => match g.canvas_new("") {
                Some(c) => *self.canvas.insert(c),
                None => return,
            },
        };
        let (w, h) = (p.width, p.height);
        g.canvas_draw(
            canvas,
            &[Op::Width(f64::from(w)), Op::Height(f64::from(h)), Op::PutImageData(Arc::new(p), 0.0, 0.0)],
        );
        if let Some(t) = g.canvas_publish(canvas, w, h) {
            self.texture = t;
        }
    }
}

/// The worker's picture (`{ width, height, data }`, RGBA rows top first) as pixels.
fn picture_of(answer: &Value) -> Result<ImageData, String> {
    let unreadable = || "The picture the model made can't be read".to_owned();
    let Value::Object(o) = answer else { return Err(unreadable()) };
    let size = |k: &str| match o.get(k) {
        Some(Value::Num(n)) if n.fract() == 0.0 && *n >= 1.0 && *n <= f64::from(u16::MAX) => Some(*n as u32),
        _ => None,
    };
    let (Some(width), Some(height)) = (size("width"), size("height")) else { return Err(unreadable()) };
    let rgba: Vec<u8> = match o.get("data") {
        Some(Value::Array(data)) => data.iter().map(|v| clamped(to_number(v))).collect(),
        Some(Value::Bytes(data)) => data.to_vec(),
        _ => return Err(unreadable()),
    };
    if rgba.len() != (width * height * 4) as usize {
        return Err(unreadable());
    }
    Ok(ImageData { id: 0, width, height, rgba: rgba.into() })
}

/// `imageStates`, by node; and the pictures still being made when their node let go (Stop,
/// deletion), taken as they land so the host lets them go too.
#[derive(Default)]
pub struct Pictures {
    states: HashMap<String, Picture>,
    orphans: Vec<Ticket>,
}

impl Pictures {
    /// The state's dispose: the canvas and its texture freed; a picture being made is dropped.
    fn forget(&mut self, p: Picture, net: &mut dyn Net) {
        self.orphans.extend(p.making);
        if let (Some(c), Some(g)) = (p.canvas, net.gfx()) {
            g.canvas_free(c);
        }
    }
}

impl Shared for Pictures {
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        self.orphans.retain(|t| net.ai_infer_answer(*t).is_none());
    }

    fn dispose_all(&mut self, net: &mut dyn Net) {
        for p in std::mem::take(&mut self.states).into_values() {
            self.forget(p, net);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            if let Some(p) = self.states.remove(&id) {
                self.forget(p, net);
            }
        }
    }
}

#[derive(Default)]
pub struct TextToImage;

impl Node for TextToImage {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let model = match ctx.control("model") {
            v if v.truthy() => to_js_string(v),
            _ => DEFAULT_MODEL.to_owned(),
        };
        let pressed = ctx.input("trigger").truthy();
        let prompt = js_trim(&ctx.str("prompt", "")).to_owned();

        let (pictures, net, _) = ctx.shared_net::<Pictures>();
        let Some(net) = net else { return Err(NodeError::new("text-to-image runs with a host")) };
        let st = pictures.states.entry(id.clone()).or_insert_with(Picture::new);
        st.settle(net);
        let done = std::mem::take(&mut st.ready);
        let was_pressed = std::mem::replace(&mut st.pressed, pressed);
        // The press is taken only when there's no edge (`||`).
        let rising = (pressed && !was_pressed) || ctx.take_press("trigger");

        let (pictures, net, _) = ctx.shared_net::<Pictures>();
        let (st, net) = (pictures.states.get_mut(&id).expect("made above"), net.expect("there above"));
        let error = match net.ai_model(TASK, &model) {
            AiModel::Loaded => {
                net.ai_model_need(&id, None);
                if rising && st.making.is_none() {
                    if prompt.is_empty() {
                        st.error = "Give a prompt".into();
                    } else {
                        st.error.clear();
                        st.progress = 0.0;
                        let t = net.ai_infer(TASK, &model, "generateImage", &[Value::Str(prompt)]);
                        st.making = Some(t);
                        st.reporting = Some(t);
                    }
                }
                st.error.clone()
            }
            state => {
                net.ai_model_need(&id, Some((TASK, &model)));
                if state == AiModel::Loading { String::new() } else { NOT_LOADED.into() }
            }
        };

        let mut out = Outputs::new();
        out.insert("texture".into(), st.texture.clone());
        if !st.texture.is_nullish() {
            out.insert("_display".into(), st.texture.clone());
        }
        out.insert("generating".into(), Value::Bool(st.making.is_some()));
        out.insert("progress".into(), Value::Num(st.progress));
        out.insert("done".into(), Value::Bool(done));
        out.insert("_error".into(), if error.is_empty() { Value::Null } else { Value::from(error.as_str()) });
        out.insert("error".into(), Value::Str(error));
        Ok(out)
    }
}
