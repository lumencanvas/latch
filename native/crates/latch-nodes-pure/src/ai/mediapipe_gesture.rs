//! `mediapipe-gesture` (registry/ai/mediapipe-gesture/node.ts): Gesture Recognition. The host's
//! MediaPipe gesture recognizer looks at the `<video>` on its input
//! ([`Net::mp_recognize_gestures`], which loads the model in the frame that first looks), and the
//! node hands on the first hand's gesture when it's sure enough, its landmarks and handedness, and
//! every hand's gesture it is sure of. What it last found is the AI module's (`nodeCache`).
//!
//! [`Net::mp_recognize_gestures`]: latch_core::net::Net::mp_recognize_gestures

use super::mediapipe::look;
use super::mediapipe_audio::AiModule;
use super::mediapipe_pose::landmarks_value;
use latch_core::net::GestureResult;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value, js_ge};

/// The outputs, in the executor's order.
fn outputs(shown: [Value; 6], detected: bool, loading: bool) -> Outputs {
    let names = ["gesture", "confidence", "landmarks", "handedness", "handCount", "allGestures"];
    let mut out: Outputs = names.into_iter().map(String::from).zip(shown).collect();
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

fn none() -> Value {
    Value::array(Vec::new())
}

/// `score || 0`.
fn score_or_zero(score: Option<f64>) -> f64 {
    score.filter(|s| *s != 0.0 && !s.is_nan()).unwrap_or(0.0)
}

#[derive(Default)]
pub struct MediapipeGesture;

impl Node for MediapipeGesture {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let threshold = ctx.control_or("confidenceThreshold", Value::Num(0.5));
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = |name: &str| format!("{id}:{name}");
        let held = |ai: &AiModule, name: &str, or: Value| ai.cached(&key(name)).cloned().unwrap_or(or);

        if !enabled.truthy() || !video.truthy() {
            let loading = ctx.net().is_some_and(|n| n.mp_loading("gesture"));
            let ai = ctx.shared::<AiModule>();
            let shown = [
                Value::from("None"),
                Value::Num(0.0),
                held(ai, "landmarks", none()),
                Value::from(""),
                Value::Num(0.0),
                none(),
            ];
            return Ok(outputs(shown, false, loading));
        }

        let looked = match ctx.net() {
            None => Some(Err("MediaPipe isn't in this build".into())),
            Some(net) => look(net, "gesture", total * 1000.0, |n, t| n.mp_recognize_gestures(&video, t)),
        };
        let ai = ctx.shared::<AiModule>();
        let Some(looked) = looked else {
            let shown = [
                held(ai, "gesture", Value::from("None")),
                held(ai, "confidence", Value::Num(0.0)),
                held(ai, "landmarks", none()),
                Value::from(""),
                Value::Num(0.0),
                none(),
            ];
            return Ok(outputs(shown, false, true));
        };
        let result: GestureResult = match looked {
            Ok(Some(r)) if !r.gestures.is_empty() => r,
            Ok(_) => {
                ai.set_cached(key("detected"), Value::Bool(false));
                ai.clear_cached(&id, &["gesture", "confidence", "landmarks", "allGestures"]);
                let shown = [Value::from("None"), Value::Num(0.0), none(), Value::from(""), Value::Num(0.0), none()];
                return Ok(outputs(shown, false, false));
            }
            Err(message) => {
                let shown = [
                    held(ai, "gesture", Value::from("None")),
                    Value::Num(0.0),
                    held(ai, "landmarks", none()),
                    Value::from(""),
                    Value::Num(0.0),
                    none(),
                ];
                let mut out = outputs(shown, false, false);
                out.insert("_error".into(), Value::from(message));
                return Ok(out);
            }
        };

        let all: Vec<Value> = result
            .gestures
            .iter()
            .enumerate()
            .filter_map(|(i, list)| {
                let top = list.first();
                let name = top.map(|(n, _)| n.as_str()).filter(|n| !n.is_empty()).unwrap_or("None");
                let confidence = score_or_zero(top.map(|(_, s)| *s));
                if !js_ge(&Value::Num(confidence), &threshold) {
                    return None;
                }
                let mut m = Map::new();
                m.insert("gesture".into(), Value::from(name));
                m.insert("confidence".into(), Value::Num(confidence));
                m.insert("handedness".into(), Value::from(result.handedness.get(i).map_or("", |c| c.name.as_str())));
                m.insert("landmarks".into(), landmarks_value(result.landmarks.get(i).map_or(&[][..], Vec::as_slice)));
                Some(Value::object(m))
            })
            .collect();
        let all = Value::array(all);
        let top = result.gestures.first().and_then(|l| l.first());
        let top_score = score_or_zero(top.map(|(_, s)| *s));
        let sure = js_ge(&Value::Num(top_score), &threshold);
        let name = top.map(|(n, _)| n.as_str()).filter(|n| sure && !n.is_empty()).unwrap_or("None");
        let confidence = if sure { top_score } else { 0.0 };
        let landmarks = landmarks_value(result.landmarks.first().map_or(&[][..], Vec::as_slice));

        ai.set_cached(key("gesture"), Value::from(name));
        ai.set_cached(key("confidence"), Value::Num(confidence));
        ai.set_cached(key("landmarks"), landmarks.clone());
        ai.set_cached(key("allGestures"), all.clone());
        ai.set_cached(key("detected"), Value::Bool(name != "None"));
        let shown = [
            Value::from(name),
            Value::Num(confidence),
            landmarks,
            Value::from(result.handedness.first().map_or("", |c| c.name.as_str())),
            Value::Num(result.landmarks.len() as f64),
            all,
        ];
        Ok(outputs(shown, name != "None", false))
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<MediapipeGesture>("mediapipe-gesture").faked_tests("they mock the MediaPipe service")];
