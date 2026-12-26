//! What the flow shows (`host/outputs.ts`).

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type OutputsHost;

    #[wasm_bindgen(method)]
    pub fn show(this: &OutputsHost, id: &str, texture: &JsValue);
    #[wasm_bindgen(method)]
    pub fn free(this: &OutputsHost, id: &str);
    #[wasm_bindgen(method, js_name = windowOpen)]
    pub fn window_open(this: &OutputsHost, id: &str) -> bool;
    #[wasm_bindgen(method, js_name = screenAwake)]
    pub fn screen_awake(this: &OutputsHost, hold: bool);
}
