//! The AI service (`host/ai.ts`).

use super::js::{get, items, num, pair};
use crate::bridge::{to_js, to_value};
use js_sys::{Array, Float32Array};
use latch_core::net::{AiModel, DepthMap, DetectAsk, Detector, SegmentAsk, SegmentWhat, Ticket};
use latch_value::{Map, Value};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type AiHost;

    #[wasm_bindgen(method, js_name = model)]
    fn js_model(this: &AiHost, task: &str, model: &str) -> String;
    #[wasm_bindgen(method, js_name = modelProgress)]
    pub fn model_progress(this: &AiHost, task: &str, model: &str) -> f64;
    #[wasm_bindgen(method)]
    fn needs(this: &AiHost, node: &str, task: &str, model: &str);
    #[wasm_bindgen(method, js_name = needsNothing)]
    fn needs_nothing(this: &AiHost, node: &str);

    #[wasm_bindgen(method, js_name = take)]
    fn js_take(this: &AiHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = takenLanded)]
    pub fn taken_landed(this: &AiHost) -> Option<f64>;
    #[wasm_bindgen(method, js_name = takenOn)]
    pub fn taken_on(this: &AiHost) -> Option<f64>;
    #[wasm_bindgen(method, js_name = takeReport)]
    fn js_take_report(this: &AiHost, ticket: f64) -> Option<f64>;
    #[wasm_bindgen(method, js_name = takeDetecting)]
    fn js_take_detecting(this: &AiHost) -> JsValue;
    #[wasm_bindgen(method, js_name = cancel)]
    fn js_cancel(this: &AiHost, ticket: f64);

    #[wasm_bindgen(method, js_name = infer)]
    fn js_infer(this: &AiHost, method: &str, args: Array, model: &str) -> f64;
    #[wasm_bindgen(method, js_name = depth)]
    fn js_depth(this: &AiHost, image: &JsValue, model: &str) -> f64;
    #[wasm_bindgen(method, js_name = detect)]
    fn js_detect(
        this: &AiHost,
        yolo: bool,
        image: &JsValue,
        model: &JsValue,
        threshold: &JsValue,
        iou: &JsValue,
    ) -> f64;
    #[wasm_bindgen(method, js_name = segment)]
    fn js_segment(this: &AiHost, image: &JsValue, wanted: &JsValue, model: &str, reuse: bool, key: &str) -> f64;
    #[wasm_bindgen(method, js_name = transcribe)]
    fn js_transcribe(this: &AiHost, audio: Float32Array, model: &str) -> f64;
    #[wasm_bindgen(method, js_name = audioToMidi)]
    fn js_audio_to_midi(this: &AiHost, mono: Float32Array, options: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = separateStems)]
    fn js_separate_stems(this: &AiHost, left: Float32Array, right: Float32Array, quality: &str) -> f64;
    #[wasm_bindgen(method, js_name = cloneVoice)]
    fn js_clone_voice(this: &AiHost, mono: Float32Array) -> f64;
    #[wasm_bindgen(method, js_name = vad)]
    fn js_vad(this: &AiHost, key: &str, frames: Float32Array) -> f64;
    #[wasm_bindgen(method, js_name = vadRelease)]
    pub fn vad_release(this: &AiHost, key: &str);
}

fn object<const N: usize>(fields: [(&str, Value); N]) -> Value {
    Value::object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect::<Map>())
}

impl AiHost {
    pub fn model(&self, task: &str, model: &str) -> AiModel {
        match self.js_model(task, model).as_str() {
            "loaded" => AiModel::Loaded,
            "loading" => AiModel::Loading,
            _ => AiModel::Absent,
        }
    }

    pub fn model_need(&self, node: &str, need: Option<(&str, &str)>) {
        match need {
            Some((task, model)) => self.needs(node, task, model),
            None => self.needs_nothing(node),
        }
    }

    /// What a run came to, once: its answer as the page has it, or why it failed.
    fn take(&self, ticket: Ticket) -> Option<Result<JsValue, String>> {
        let answer = self.js_take(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        Some(get(&answer, "failed").as_string().map_or_else(|| Ok(get(&answer, "value")), Err))
    }

    pub fn answer(&self, ticket: Ticket) -> Option<Result<Value, String>> {
        Some(self.take(ticket)?.map(|v| to_value(&v)))
    }

    pub fn depth_answer(&self, ticket: Ticket) -> Option<Result<DepthMap, String>> {
        let map = |v: JsValue| DepthMap {
            width: num(&v, "width") as u32,
            height: num(&v, "height") as u32,
            channels: num(&v, "channels") as u32,
            data: js_sys::Float64Array::new(&get(&v, "data")).to_vec(),
        };
        Some(self.take(ticket)?.map(map))
    }

    pub fn report(&self, ticket: Ticket) -> Option<f64> {
        self.js_take_report(ticket as f64)
    }

    pub fn detecting(&self) -> Vec<(Ticket, f64)> {
        items(&self.js_take_detecting()).filter_map(|r| pair(&r)).map(|(t, p)| (t as Ticket, p)).collect()
    }

    pub fn cancel(&self, ticket: Ticket) {
        self.js_cancel(ticket as f64);
    }

    pub fn infer(&self, method: &str, args: &[Value], model: &str) -> Ticket {
        self.js_infer(method, args.iter().map(to_js).collect(), model) as Ticket
    }

    pub fn depth(&self, image: &Value, model: &str) -> Ticket {
        self.js_depth(&to_js(image), model) as Ticket
    }

    pub fn detect(&self, ask: &DetectAsk<'_>) -> Ticket {
        let yolo = ask.detector == Detector::Yolo;
        let [image, model, threshold, iou] = [ask.image, ask.model, ask.threshold, ask.iou].map(to_js);
        self.js_detect(yolo, &image, &model, &threshold, &iou) as Ticket
    }

    pub fn segment(&self, ask: &SegmentAsk<'_>) -> Ticket {
        let wanted = match ask.what {
            SegmentWhat::Points(points) => {
                let point = |&(x, y, label): &(f64, f64, f64)| {
                    object([("x", Value::Num(x)), ("y", Value::Num(y)), ("label", Value::Num(label))])
                };
                object([("points", Value::array(points.iter().map(point).collect()))])
            }
            SegmentWhat::Everything { per_side, min_score, min_area, max_segments } => object([
                ("perSide", Value::Num(per_side)),
                ("minScore", Value::Num(min_score)),
                ("minArea", Value::Num(min_area)),
                ("maxSegments", Value::Num(max_segments)),
            ]),
        };
        let image = Value::Opaque(format!("handle:image-data#{}", ask.image.id));
        self.js_segment(&to_js(&image), &to_js(&wanted), ask.model, ask.reuse, ask.key) as Ticket
    }

    pub fn transcribe(&self, model: &str, audio: &[f32]) -> Ticket {
        self.js_transcribe(Float32Array::from(audio), model) as Ticket
    }

    pub fn audio_to_midi(&self, mono: &[f32], options: &Value) -> Ticket {
        self.js_audio_to_midi(Float32Array::from(mono), &to_js(options)) as Ticket
    }

    pub fn separate_stems(&self, left: &[f32], right: &[f32], quality: &str) -> Ticket {
        self.js_separate_stems(Float32Array::from(left), Float32Array::from(right), quality) as Ticket
    }

    pub fn clone_voice(&self, mono: &[f32]) -> Ticket {
        self.js_clone_voice(Float32Array::from(mono)) as Ticket
    }

    pub fn vad(&self, key: &str, frames: &[f32]) -> Ticket {
        self.js_vad(key, Float32Array::from(frames)) as Ticket
    }
}
