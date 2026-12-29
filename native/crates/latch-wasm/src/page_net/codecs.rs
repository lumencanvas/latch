//! The browser's video codecs (`host/codecs.ts`).

use super::js::{get, items, message, num, on};
use crate::bridge;
use js_sys::{Array, Uint8Array};
use latch_core::net::{CodecState, Coded};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type CodecsHost;

    #[wasm_bindgen(method)]
    pub fn available(this: &CodecsHost) -> bool;
    #[wasm_bindgen(method)]
    pub fn create(this: &CodecsHost, encoder: bool) -> u32;
    #[wasm_bindgen(method, catch, js_name = configure)]
    fn js_configure(this: &CodecsHost, codec: u32, config: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch, js_name = decode)]
    fn js_decode(this: &CodecsHost, codec: u32, kind: &str, timestamp: f64, data: Uint8Array) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch, js_name = frame)]
    fn js_frame(this: &CodecsHost, canvas: &JsValue, timestamp: f64) -> Result<u32, JsValue>;
    #[wasm_bindgen(method, catch, js_name = encode)]
    fn js_encode(this: &CodecsHost, codec: u32, frame: u32, key_frame: bool) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch, js_name = reset)]
    fn js_reset(this: &CodecsHost, codec: u32) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch, js_name = close)]
    fn js_close(this: &CodecsHost, codec: u32) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = state)]
    fn js_state(this: &CodecsHost, codec: u32) -> String;
    #[wasm_bindgen(method)]
    pub fn queue(this: &CodecsHost, codec: u32) -> f64;
    #[wasm_bindgen(method, js_name = take)]
    fn js_take(this: &CodecsHost, codec: u32) -> Array;
    #[wasm_bindgen(method, js_name = encodes)]
    fn js_encodes(this: &CodecsHost, config: &JsValue) -> Option<bool>;
}

/// What a call threw, as the nodes read one: `<name>: <message>`.
fn thrown(e: JsValue) -> String {
    match get(&e, "name").as_string() {
        Some(name) => format!("{name}: {}", message(&e)),
        None => message(&e),
    }
}

fn coded(made: &JsValue) -> Coded {
    if on(made, "failed") {
        return Coded::Error;
    }
    let frame = get(made, "frame");
    if frame.is_object() {
        return Coded::Frame {
            frame: bridge::number(&frame, "frame"),
            width: num(made, "width") as u32,
            height: num(made, "height") as u32,
        };
    }
    Coded::Chunk {
        key: on(made, "key"),
        timestamp: num(made, "timestamp"),
        data: Uint8Array::from(get(made, "bytes")).to_vec(),
    }
}

impl CodecsHost {
    pub fn configure(&self, codec: u32, config: &Value) -> Result<(), String> {
        self.js_configure(codec, &bridge::to_js(config)).map_err(thrown)
    }

    pub fn decode(&self, codec: u32, key: bool, timestamp: f64, data: &[u8]) -> Result<(), String> {
        let kind = if key { "key" } else { "delta" };
        self.js_decode(codec, kind, timestamp, Uint8Array::from(data)).map_err(thrown)
    }

    pub fn frame(&self, canvas: &JsValue, timestamp: f64) -> Option<u32> {
        self.js_frame(canvas, timestamp).ok()
    }

    pub fn encode(&self, codec: u32, frame: u32, key_frame: bool) -> Result<(), String> {
        self.js_encode(codec, frame, key_frame).map_err(thrown)
    }

    pub fn reset(&self, codec: u32) -> Result<(), String> {
        self.js_reset(codec).map_err(thrown)
    }

    pub fn close(&self, codec: u32) -> Result<(), String> {
        self.js_close(codec).map_err(thrown)
    }

    pub fn state(&self, codec: u32) -> CodecState {
        match self.js_state(codec).as_str() {
            "configured" => CodecState::Configured,
            "unconfigured" => CodecState::Unconfigured,
            _ => CodecState::Closed,
        }
    }

    pub fn take(&self, codec: u32) -> Vec<Coded> {
        items(&self.js_take(codec)).map(|m| coded(&m)).collect()
    }

    pub fn encodes(&self, config: &Value) -> Option<bool> {
        self.js_encodes(&bridge::to_js(config))
    }
}
