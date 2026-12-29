//! MediaPipe (`host/mediapipe.ts`).

use super::js::{get, items, num, numbers, text};
use crate::bridge::{to_js, to_value};
use js_sys::{Float32Array, Float64Array};
use latch_core::net::{
    AudioCategory, FaceResult, GestureResult, HandResult, MpCategory, MpDetection, MpLandmark, PoseResult, Ticket,
};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type MediaPipeHost;

    #[wasm_bindgen(method)]
    pub fn loading(this: &MediaPipeHost, task: &str) -> bool;
    #[wasm_bindgen(method, js_name = pacesItself)]
    pub fn paces_itself(this: &MediaPipeHost, task: &str) -> bool;
    #[wasm_bindgen(method, js_name = ready)]
    fn js_ready(this: &MediaPipeHost, task: &str, asked: f64, max_people: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = pose)]
    fn js_pose(this: &MediaPipeHost, video: &JsValue, asked: f64, max_people: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = face)]
    fn js_face(this: &MediaPipeHost, video: &JsValue, asked: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = hands)]
    fn js_hands(this: &MediaPipeHost, video: &JsValue, asked: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = gestures)]
    fn js_gestures(this: &MediaPipeHost, video: &JsValue, asked: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = objects)]
    fn js_objects(this: &MediaPipeHost, video: &JsValue, asked: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = segments)]
    fn js_segments(this: &MediaPipeHost, video: &JsValue, asked: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = classify)]
    fn js_classify(this: &MediaPipeHost, samples: Float32Array, rate: f64) -> f64;
    #[wasm_bindgen(method, js_name = takeClassified)]
    fn js_take_classified(this: &MediaPipeHost, ticket: f64) -> JsValue;
}

/// The page's answer, or nothing seen.
fn seen(js: JsValue) -> Option<JsValue> {
    js.is_object().then_some(js)
}

/// Each body's, face's or hand's landmarks: x, y, z, visibility and presence (NaN for none).
fn marks(js: &JsValue, k: &str) -> Vec<Vec<MpLandmark>> {
    items(&get(js, k))
        .map(|flat| {
            Float64Array::from(flat)
                .to_vec()
                .as_chunks::<5>()
                .0
                .iter()
                .map(|&[x, y, z, visibility, presence]| MpLandmark {
                    x,
                    y,
                    z,
                    visibility,
                    presence: (!presence.is_nan()).then_some(presence),
                })
                .collect()
        })
        .collect()
}

fn categories(js: &JsValue) -> Vec<MpCategory> {
    items(js)
        .map(|c| MpCategory {
            index: num(&c, "index"),
            score: num(&c, "score"),
            name: text(&c, "categoryName"),
            display_name: text(&c, "displayName"),
        })
        .collect()
}

impl MediaPipeHost {
    pub fn ready(&self, task: &str, asked: f64, max_people: u32) -> Result<bool, String> {
        let r = self.js_ready(task, asked, max_people);
        r.as_string().map_or_else(|| Ok(r.is_truthy()), Err)
    }

    pub fn pose(&self, video: &Value, asked: f64, max_people: u32) -> Option<PoseResult> {
        let r = seen(self.js_pose(&to_js(video), asked, max_people))?;
        Some(PoseResult { landmarks: marks(&r, "landmarks"), world_landmarks: marks(&r, "world") })
    }

    pub fn face(&self, video: &Value, asked: f64) -> Option<FaceResult> {
        let r = seen(self.js_face(&to_js(video), asked))?;
        Some(FaceResult {
            landmarks: marks(&r, "landmarks"),
            blendshapes: items(&get(&r, "blendshapes")).map(|b| categories(&b)).collect(),
            matrices: items(&get(&r, "matrices")).map(|m| numbers(&m)).collect(),
        })
    }

    pub fn hands(&self, video: &Value, asked: f64) -> Option<HandResult> {
        let r = seen(self.js_hands(&to_js(video), asked))?;
        Some(HandResult {
            landmarks: marks(&r, "landmarks"),
            world_landmarks: marks(&r, "world"),
            handedness: categories(&get(&r, "handedness")),
        })
    }

    pub fn gestures(&self, video: &Value, asked: f64) -> Option<GestureResult> {
        let r = seen(self.js_gestures(&to_js(video), asked))?;
        Some(GestureResult {
            gestures: items(&get(&r, "gestures"))
                .map(|g| items(&g).map(|c| (text(&c, "categoryName"), num(&c, "score"))).collect())
                .collect(),
            handedness: categories(&get(&r, "handedness")),
            landmarks: marks(&r, "landmarks"),
            world_landmarks: marks(&r, "world"),
        })
    }

    pub fn objects(&self, video: &Value, asked: f64) -> Option<Vec<MpDetection>> {
        let found = seen(self.js_objects(&to_js(video), asked))?;
        let detection = |d: JsValue| {
            let b = get(&d, "boundingBox");
            MpDetection {
                bounding_box: ["originX", "originY", "width", "height", "angle"].map(|k| num(&b, k)),
                categories: categories(&get(&d, "categories")),
            }
        };
        Some(items(&found).map(detection).collect())
    }

    pub fn segments(&self, video: &Value, asked: f64) -> Option<Value> {
        seen(self.js_segments(&to_js(video), asked)).map(|mask| to_value(&mask))
    }

    pub fn classify(&self, samples: &[f32], rate: f64) -> Ticket {
        self.js_classify(Float32Array::from(samples), rate) as Ticket
    }

    pub fn classified(&self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        let answer = seen(self.js_take_classified(ticket as f64))?;
        if let Some(why) = get(&answer, "failed").as_string() {
            return Some(Err(why));
        }
        let categories = seen(get(&answer, "categories")).map(|c| {
            items(&c).map(|c| AudioCategory { name: text(&c, "categoryName"), score: num(&c, "score") }).collect()
        });
        Some(Ok(categories))
    }
}
