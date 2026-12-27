//! The page itself: its address, console and localStorage (`host/page.ts`).

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type PageItself;

    #[wasm_bindgen(method)]
    pub fn url(this: &PageItself) -> String;
    #[wasm_bindgen(method)]
    pub fn print(this: &PageItself, line: &str, value: &JsValue);
    #[wasm_bindgen(method, js_name = wakeFor)]
    pub fn wake_for(this: &PageItself, node: &str, at: Option<f64>, now: f64);
    #[wasm_bindgen(method)]
    pub fn woke(this: &PageItself, node: &str);
    #[wasm_bindgen(method, js_name = localGet)]
    pub fn local_get(this: &PageItself, key: &str) -> Option<String>;
    #[wasm_bindgen(method, js_name = localSet)]
    pub fn local_set(this: &PageItself, key: &str, value: &str);
}
