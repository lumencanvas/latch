//! The vision-language models (registry/ai/vla, registry/ai/image-captioning): a picture and a
//! question, answered by a small model on this device (a worker call) or, with Engine on Your
//! endpoint, by an AI Endpoint connection's vision model (`askEndpoint`: the picture as a JPEG).

use super::depth::supported;
use super::infer::{self, Ask};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_number;

pub const NODES: &[Ported] = &[Ported::new::<Vla>("vla"), Ported::new::<ImageCaptioning>("image-captioning")];

const UNSUPPORTED: &str = "Unsupported image input. Wire a Webcam, Image Loader or another texture.";
const CAPTION_QUESTION: &str = "Describe this image in one sentence.";

/// `x ?? fallback`.
fn or(v: &Value, fallback: Value) -> Value {
    if v.is_nullish() { fallback } else { v.clone() }
}

/// `noEndpointMessage(ctx)`.
fn no_endpoint_message(ctx: &Ctx<'_>) -> &'static str {
    if ctx.control("endpoint").truthy() {
        "The AI Endpoint isn't connected: connect it in Connections"
    } else {
        "Choose an AI Endpoint connection"
    }
}

/// `visionEndpoint(ctx)`: whether Engine is Your endpoint, and the connection's id when one is
/// chosen and up.
fn vision_endpoint(ctx: &mut Ctx<'_>) -> (bool, Option<String>) {
    if !matches!(ctx.control("engine"), Value::Str(e) if e == "endpoint") {
        return (false, None);
    }
    let found = ctx.connection_from("endpoint", Some("ai-endpoint")).is_some_and(|c| c.ai_endpoint().is_some());
    let id = match ctx.read("endpoint") {
        Value::Str(id) if found => Some(id.clone()),
        _ => None,
    };
    (true, id)
}

/// What differs between the two nodes.
struct Kind {
    node: &'static str,
    task: &'static str,
    method: &'static str,
    not_loaded: Option<&'static str>,
    /// The output the answer goes to.
    output: &'static str,
}

/// The run both share: a picture read when due, asked of the device's model or the endpoint.
fn run_vision(ctx: &mut Ctx<'_>, kind: &Kind, question: Value, max_tokens: Value) -> Result<Outputs, NodeError> {
    let id = ctx.node_id.to_owned();
    let image = ctx.input("image").clone();
    let trigger = ctx.input("trigger").clone();
    let ok = supported(&image);
    let model = infer::model_id(ctx);
    let frame = ctx.frame_count;
    let interval = or(ctx.control("interval"), Value::Num(120.0));
    let (remote, endpoint) = vision_endpoint(ctx);
    let no_endpoint = no_endpoint_message(ctx);
    let (module, net, now) = infer::module(ctx, kind.node)?;

    let last_frame = module.cached(&id).last_frame.unwrap_or(0.0);
    let fired = module.trigger_fired(&id, &trigger);
    let elapsed = last_frame == 0.0 || last_frame.is_nan() || frame - last_frame >= to_number(&interval);
    let ask = Ask { node: &id, model: &model, task: kind.task, not_loaded: kind.not_loaded, remote };
    let read = infer::image_for_inference(module, net, &ask, &image, fired || elapsed, fired);
    let should_run = read.is_some() && (!remote || endpoint.is_some());
    let mut out = Outputs::new();
    let outcome = match (&endpoint, remote) {
        (Some(e), true) => infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::endpoint(e, &image, read.as_ref(), &question, max_tokens),
        ),
        _ => {
            let args = || {
                let picture = read.as_ref().map_or(Value::Null, infer::image_arg);
                if kind.method == "visionAction" {
                    vec![picture, question.clone(), max_tokens.clone()]
                } else {
                    vec![picture]
                }
            };
            infer::run(module, net, &mut out, &ask, should_run, now, infer::worker(&ask, kind.method, args))
        }
    };
    if remote && endpoint.is_none() {
        out.insert("error".into(), Value::Str(no_endpoint.into()));
    }
    if outcome.started {
        module.cached(&id).last_frame = Some(frame);
    }
    out.insert(kind.output.into(), or(&outcome.result.unwrap_or(Value::Undefined), Value::Str(String::new())));
    // A missing or unreadable picture clears a stale answer (once the model is loaded); one wired
    // that can't be read is the error.
    if outcome.state != infer::State::NotLoaded && !ok {
        out.insert(kind.output.into(), Value::Str(String::new()));
        if image.truthy() {
            out.insert("error".into(), Value::Str(UNSUPPORTED.into()));
        }
    }
    Ok(out)
}

/// `vlaExecutor`: an instruction about a picture, answered with an action.
#[derive(Default)]
pub struct Vla;

impl Node for Vla {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // The Instruction input, else the control's, else none (`||`).
        let instruction = match ctx.input("instruction") {
            v if v.truthy() => v.clone(),
            _ => match ctx.control("instruction") {
                v if v.truthy() => v.clone(),
                _ => Value::Str(String::new()),
            },
        };
        let max_tokens = Value::Num(to_number(&or(ctx.control("maxTokens"), Value::Num(64.0))).floor());
        let kind = Kind {
            node: "vla",
            task: "image-text-to-text",
            method: "visionAction",
            not_loaded: Some("Model not loaded. Open AI Model Manager \u{2192} Vision-Language (VLA) \u{2192} Load."),
            output: "action",
        };
        run_vision(ctx, &kind, instruction, max_tokens)
    }
}

/// `imageCaptioningExecutor`: a sentence about a picture.
#[derive(Default)]
pub struct ImageCaptioning;

impl Node for ImageCaptioning {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let kind = Kind {
            node: "image-captioning",
            task: "image-to-text",
            method: "captionImage",
            not_loaded: None,
            output: "caption",
        };
        run_vision(ctx, &kind, Value::Str(CAPTION_QUESTION.into()), Value::Num(96.0))
    }
}
