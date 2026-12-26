//! OpenCV (`host/cv.ts`).

use super::js::{get, num};
use crate::bridge::{map_from_js, to_js, to_value};
use latch_core::net::{CvAnswer, CvStatus, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type CvHost;

    #[wasm_bindgen(method, js_name = status)]
    fn js_status(this: &CvHost) -> JsValue;
    #[wasm_bindgen(method)]
    pub fn load(this: &CvHost);
    #[wasm_bindgen(method, js_name = process)]
    fn js_process(this: &CvHost, node: &str, op: &str, params: &JsValue, source: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = take)]
    fn js_take(this: &CvHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method)]
    pub fn dispose(this: &CvHost, node: &str);
    #[wasm_bindgen(method, js_name = disposeAll)]
    pub fn dispose_all(this: &CvHost);
}

impl CvHost {
    pub fn status(&self) -> CvStatus {
        let s = self.js_status();
        if let Some(why) = get(&s, "failed").as_string() {
            return CvStatus::Failed(why);
        }
        match s.as_string().as_deref() {
            Some("ready") => CvStatus::Ready,
            Some("loading") => CvStatus::Loading,
            _ => CvStatus::Unloaded,
        }
    }

    pub fn process(&self, node: &str, op: &str, params: &Value, source: &Value) -> Ticket {
        self.js_process(node, op, &to_js(params), &to_js(source)) as Ticket
    }

    pub fn answer(&self, ticket: Ticket) -> Option<Result<CvAnswer, String>> {
        let answer = self.js_take(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        if let Some(why) = get(&answer, "failed").as_string() {
            return Some(Err(why));
        }
        Some(Ok(CvAnswer {
            texture: to_value(&get(&answer, "texture")),
            width: num(&answer, "width"),
            height: num(&answer, "height"),
            extra: map_from_js(&get(&answer, "extra")),
        }))
    }
}
