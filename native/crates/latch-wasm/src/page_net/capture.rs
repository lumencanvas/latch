//! Raw samples of a sound (`host/capture.ts`).

use super::audio::{PageAudio, floats};
use super::js::{items, message, pair};
use latch_core::net::Ticket;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type CaptureHost;

    #[wasm_bindgen(method, catch, js_name = create)]
    fn js_create(this: &CaptureHost) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = source)]
    fn js_source(this: &CaptureHost, capture: f64, node: &JsValue);
    #[wasm_bindgen(method, js_name = blocks)]
    fn js_blocks(this: &CaptureHost, capture: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = close)]
    fn js_close(this: &CaptureHost, capture: f64);
    #[wasm_bindgen(method, js_name = hasStream)]
    fn js_has_stream(this: &CaptureHost, node: &JsValue) -> bool;
}

impl CaptureHost {
    pub fn create(&self) -> Result<(Ticket, f64), String> {
        let made = self.js_create().map_err(|e| message(&e))?;
        pair(&made).map(|(n, rate)| (n as Ticket, rate)).ok_or_else(|| "no capture".into())
    }

    pub fn source(&self, capture: Ticket, node: &str) {
        if let Some(node) = PageAudio::made(node) {
            self.js_source(capture as f64, &node);
        }
    }

    pub fn blocks(&self, capture: Ticket) -> Vec<Vec<f32>> {
        items(&self.js_blocks(capture as f64)).map(|b| floats(&b)).collect()
    }

    pub fn close(&self, capture: Ticket) {
        self.js_close(capture as f64);
    }

    pub fn has_stream(&self, node: &str) -> bool {
        PageAudio::made(node).is_some_and(|node| self.js_has_stream(&node))
    }
}
