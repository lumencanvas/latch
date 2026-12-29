//! The emulators the Emulator nodes' components run (`host/emulators.ts`).

use super::js::{num, on, text};
use crate::bridge::to_value;
use latch_core::net::Emulator;
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type EmulatorsHost;

    #[wasm_bindgen(method)]
    pub fn call(this: &EmulatorsHost, node: &str, what: &str);
    #[wasm_bindgen(method)]
    pub fn input(this: &EmulatorsHost, node: &str, seat: u32, index: u32, value: f64);
    #[wasm_bindgen(method, js_name = surface)]
    fn js_surface(this: &EmulatorsHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = canvas)]
    fn js_canvas(this: &EmulatorsHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = audio)]
    fn js_audio(this: &EmulatorsHost, node: &str) -> JsValue;
}

impl EmulatorsHost {
    pub fn surface(&self, node: &str) -> Option<Emulator> {
        let s = self.js_surface(node);
        s.is_object().then(|| Emulator { core: text(&s, "core"), ready: on(&s, "ready") })
    }

    pub fn canvas(&self, node: &str) -> Option<(Value, f64, f64)> {
        let c = self.js_canvas(node);
        c.is_object().then(|| (to_value(&c), num(&c, "width"), num(&c, "height")))
    }

    /// Its stream's handle.
    pub fn audio(&self, node: &str) -> Option<String> {
        match to_value(&self.js_audio(node)) {
            Value::Opaque(handle) => Some(handle),
            _ => None,
        }
    }
}
