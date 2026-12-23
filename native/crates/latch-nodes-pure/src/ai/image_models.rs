//! The one-shot picture models on the AI service (registry/ai/image-classification,
//! registry/ai/object-detection): the picture read back when a run is due (a trigger, or every
//! Frame Interval frames), sent through `runModelInference` ([`super::infer`]).

use super::depth::supported;
use super::infer::{self, Ask, Via};
use latch_core::net::{DetectAsk, Detector};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_number;

pub const NODES: &[Ported] =
    &[Ported::new::<ImageClassification>("image-classification"), Ported::new::<ObjectDetection>("object-detection")];

const UNSUPPORTED: &str = "Unsupported image input. Wire a Webcam, Image Loader or another texture.";
/// `getDefaultModel('object-detection')` with none picked: the catalog's default.
const DETECT_MODEL: &str = "Xenova/detr-resnet-50";

/// `x ?? fallback`.
fn or(v: &Value, fallback: Value) -> Value {
    if matches!(v, Value::Undefined | Value::Null) { fallback } else { v.clone() }
}

/// `v[0]?.[key]`: none for a missing or nullish one.
fn first_field(v: &Value, key: &str) -> Option<Value> {
    let Value::Array(a) = v else { return None };
    match a.first()? {
        Value::Object(o) => o.get(key).filter(|x| !matches!(x, Value::Undefined | Value::Null)).cloned(),
        _ => None,
    }
}

/// `imageClassificationExecutor`.
#[derive(Default)]
pub struct ImageClassification;

impl Node for ImageClassification {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let image = ctx.input("image").clone();
        let trigger = ctx.input("trigger").clone();
        let top_k = or(ctx.control("topK"), Value::Num(5.0));
        let ok = supported(&image);
        let model = infer::model_id(ctx);
        let frame = ctx.frame_count;
        let interval = or(ctx.control("interval"), Value::Num(60.0));
        let (module, net, now) = infer::module(ctx, "image-classification")?;

        let last_frame = module.cached(&id).last_frame.unwrap_or(0.0);
        let fired = module.trigger_fired(&id, &trigger);
        let elapsed = last_frame == 0.0 || last_frame.is_nan() || frame - last_frame >= to_number(&interval);
        let ask = Ask { node: &id, model: &model, task: "image-classification", not_loaded: None, remote: false };
        let read = infer::image_for_inference(module, net, &ask, &image, fired || elapsed, fired);
        let should_run = read.is_some();
        let mut out = Outputs::new();
        let outcome = infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::worker(&ask, "classifyImage", || vec![read.as_ref().map_or(Value::Null, infer::image_arg), top_k]),
        );
        if outcome.started {
            module.cached(&id).last_frame = Some(frame);
        }

        let labels = or(&outcome.result.unwrap_or(Value::Undefined), Value::array(Vec::new()));
        out.insert("topLabel".into(), first_field(&labels, "label").unwrap_or(Value::Str(String::new())));
        out.insert("topScore".into(), first_field(&labels, "score").unwrap_or(Value::Num(0.0)));
        out.insert("labels".into(), labels);
        // A picture wired that can't be read is the error, once the model is loaded.
        if outcome.state != infer::State::NotLoaded && image.truthy() && !ok {
            out.insert("error".into(), Value::Str(UNSUPPORTED.into()));
        }
        Ok(out)
    }
}

/// `objectDetectionExecutor`.
#[derive(Default)]
pub struct ObjectDetection;

impl Node for ObjectDetection {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let image = ctx.input("image").clone();
        let trigger = ctx.input("trigger").clone();
        let threshold = or(ctx.control("threshold"), Value::Num(0.5));
        let ok = supported(&image);
        let model = infer::model_id(ctx);
        let frame = ctx.frame_count;
        let interval = or(ctx.control("interval"), Value::Num(60.0));
        let (module, net, now) = infer::module(ctx, "object-detection")?;

        let last_frame = module.cached(&id).last_frame.unwrap_or(0.0);
        let fired = module.trigger_fired(&id, &trigger);
        let elapsed = last_frame == 0.0 || last_frame.is_nan() || frame - last_frame >= to_number(&interval);
        let ask = Ask { node: &id, model: &model, task: "object-detection", not_loaded: None, remote: false };
        let read = infer::image_for_inference(module, net, &ask, &image, fired || elapsed, fired);
        let should_run = read.is_some();
        let mut out = Outputs::new();
        // `detectObjects(imageData, threshold, model)`: the worker's detector, by its model's name.
        let name = Value::Str(if model.is_empty() { DETECT_MODEL.to_owned() } else { model.clone() });
        let outcome = infer::run(module, net, &mut out, &ask, should_run, now, |net| {
            let read = read.as_ref().expect("a run has its picture");
            let ask = DetectAsk {
                detector: Detector::Objects,
                image: &read.image,
                width: read.width,
                height: read.height,
                model: &name,
                threshold: &threshold,
                iou: &Value::Null,
            };
            (net.ai_detect(&ask), Via::Detect)
        });
        if outcome.started {
            module.cached(&id).last_frame = Some(frame);
        }

        let objects = or(&outcome.result.unwrap_or(Value::Undefined), Value::array(Vec::new()));
        let count = match &objects {
            Value::Array(a) => Value::Num(a.len() as f64),
            _ => Value::Undefined,
        };
        out.insert("objects".into(), objects);
        out.insert("count".into(), count);
        if outcome.state != infer::State::NotLoaded && image.truthy() && !ok {
            out.insert("error".into(), Value::Str(UNSUPPORTED.into()));
        }
        Ok(out)
    }
}
