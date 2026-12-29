//! Pictures shared with other apps (`host/share.ts`).

use super::js::num;
use crate::bridge::{self, to_js};
use latch_core::net::Camera;
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type ShareHost;

    #[wasm_bindgen(method, js_name = share)]
    fn js_share(this: &ShareHost, node: &str, name: Option<&str>, flip: bool, texture: &JsValue) -> Option<String>;
    #[wasm_bindgen(method, js_name = receive)]
    fn js_receive(this: &ShareHost, node: &str, source: Option<&str>, flip: bool) -> JsValue;
}

impl ShareHost {
    pub fn share(&self, node: &str, ask: Option<(&str, bool)>, texture: Option<&Value>) -> Result<(), String> {
        let texture = texture.map_or(JsValue::NULL, to_js);
        self.js_share(node, ask.map(|a| a.0), ask.is_some_and(|a| a.1), &texture).map_or(Ok(()), Err)
    }

    /// The canvas it's drawn on stands where a camera's `<video>` would: a texture is made of either.
    pub fn receive(&self, node: &str, ask: Option<(&str, bool)>) -> Result<Option<Camera>, String> {
        let now = self.js_receive(node, ask.map(|a| a.0), ask.is_some_and(|a| a.1));
        if let Some(error) = now.as_string() {
            return Err(error);
        }
        let image = super::js::get(&now, "image");
        Ok(image.is_object().then(|| Camera {
            n: bridge::number(&image, "video"),
            width: num(&now, "width") as u32,
            height: num(&now, "height") as u32,
        }))
    }
}
