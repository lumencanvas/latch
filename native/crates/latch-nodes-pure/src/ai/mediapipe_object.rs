//! `mediapipe-object` (registry/ai/mediapipe-object/node.ts): Object Detection (MediaPipe). The
//! host's MediaPipe object detector looks at the `<video>` on its input
//! ([`Net::mp_detect_objects`], which loads the model in the frame that first looks), and the node
//! keeps the objects sure enough, of the labels asked for, at most so many, and hands on the first
//! one's label, score and box. What it last found is the AI module's (`nodeCache`).
//!
//! [`Net::mp_detect_objects`]: latch_core::net::Net::mp_detect_objects

use super::mediapipe::look;
use super::mediapipe_audio::AiModule;
use latch_core::net::{MpCategory, MpDetection};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::{relative_index, to_lower};
use latch_value::number::{js_trim, to_number};
use latch_value::{Map, Value, js_ge};

/// A category as the detector hands it on.
fn category_value(c: &MpCategory) -> Value {
    let mut m = Map::new();
    m.insert("index".into(), Value::Num(c.index));
    m.insert("score".into(), Value::Num(c.score));
    m.insert("categoryName".into(), Value::from(c.name.as_str()));
    m.insert("displayName".into(), Value::from(c.display_name.as_str()));
    Value::object(m)
}

/// `boundingBox`, in the video's pixels.
fn box_value(b: &[f64; 5]) -> Value {
    let mut m = Map::new();
    for (k, v) in ["originX", "originY", "width", "height", "angle"].into_iter().zip(b) {
        m.insert(k.into(), Value::Num(*v));
    }
    Value::object(m)
}

/// `{ boundingBox, categories }`, as the service maps each detection.
fn detection_value(d: &MpDetection) -> Value {
    let mut m = Map::new();
    m.insert("boundingBox".into(), box_value(&d.bounding_box));
    m.insert("categories".into(), Value::array(d.categories.iter().map(category_value).collect()));
    Value::object(m)
}

/// The outputs, in the executor's order.
fn outputs(lists: [Value; 3], top: [Value; 3], detected: bool, loading: bool) -> Outputs {
    let [detections, count, filtered] = lists;
    let [label, confidence, top_box] = top;
    let mut out = Outputs::new();
    out.insert("detections".into(), detections);
    out.insert("count".into(), count);
    out.insert("filtered".into(), filtered);
    out.insert("topLabel".into(), label);
    out.insert("topConfidence".into(), confidence);
    out.insert("topBox".into(), top_box);
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

fn none() -> Value {
    Value::array(Vec::new())
}

fn no_top() -> [Value; 3] {
    [Value::from(""), Value::Num(0.0), Value::Null]
}

#[derive(Default)]
pub struct MediapipeObject;

impl Node for MediapipeObject {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let min_confidence = ctx.control_or("minConfidence", Value::Num(0.5));
        let max_results = ctx.control_or("maxResults", Value::Num(10.0));
        let label_filter = ctx.control_or("labelFilter", Value::from(""));
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = |name: &str| format!("{id}:{name}");
        let held = |ai: &AiModule, name: &str, or: Value| ai.cached(&key(name)).cloned().unwrap_or(or);

        if !enabled.truthy() || !video.truthy() {
            let loading = ctx.net().is_some_and(|n| n.mp_loading("object"));
            let ai = ctx.shared::<AiModule>();
            let lists =
                [held(ai, "detections", none()), held(ai, "count", Value::Num(0.0)), held(ai, "filtered", none())];
            return Ok(outputs(lists, no_top(), false, loading));
        }

        let looked = match ctx.net() {
            None => Some(Err("MediaPipe isn't in this build".into())),
            Some(net) => look(net, "object", total * 1000.0, |n, t| n.mp_detect_objects(&video, t)),
        };
        let ai = ctx.shared::<AiModule>();
        let Some(looked) = looked else {
            return Ok(outputs([none(), Value::Num(0.0), none()], no_top(), false, true));
        };
        let failed = |ai: &AiModule, message: String| {
            let mut out = outputs([held(ai, "detections", none()), Value::Num(0.0), none()], no_top(), false, false);
            out.insert("_error".into(), Value::from(message));
            out
        };
        let found = match looked {
            Ok(Some(found)) if !found.is_empty() => found,
            Ok(_) => {
                ai.clear_cached(&id, &["detections", "count", "filtered"]);
                return Ok(outputs([none(), Value::Num(0.0), none()], no_top(), false, false));
            }
            Err(message) => return Ok(failed(ai, message)),
        };

        let mut kept: Vec<&MpDetection> = found
            .iter()
            .filter(|d| d.categories.iter().any(|c| js_ge(&Value::Num(c.score), &min_confidence)))
            .collect();
        let Value::Str(filter) = &label_filter else {
            return Ok(failed(ai, "labelFilter.split is not a function".into()));
        };
        let labels: Vec<String> = filter.split(',').map(|l| to_lower(js_trim(l))).filter(|l| !l.is_empty()).collect();
        if !labels.is_empty() {
            kept.retain(|d| d.categories.iter().any(|c| labels.contains(&to_lower(&c.name))));
        }
        kept.truncate(relative_index(to_number(&max_results), kept.len()));

        let detections = Value::array(kept.iter().map(|d| detection_value(d)).collect());
        let count = Value::Num(kept.len() as f64);
        let top = kept.first();
        let top_category = top.and_then(|d| d.categories.first());
        let label = top_category.map_or("", |c| c.name.as_str());
        let score = top_category.map_or(0.0, |c| c.score);
        let top = [
            Value::from(label),
            Value::Num(if score != 0.0 && !score.is_nan() { score } else { 0.0 }),
            top.map_or(Value::Null, |d| box_value(&d.bounding_box)),
        ];
        ai.set_cached(key("detections"), detections.clone());
        ai.set_cached(key("count"), count.clone());
        ai.set_cached(key("filtered"), detections.clone());
        let detected = !kept.is_empty();
        Ok(outputs([detections.clone(), count, detections], top, detected, false))
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<MediapipeObject>("mediapipe-object").faked_tests("they mock the MediaPipe service")];
