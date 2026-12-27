//! The screen a node shares (`host/screen.ts`).

use super::js::{get, num, on, text};
use crate::bridge;
use latch_core::net::{Camera, Display};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type ScreenHost;

    #[wasm_bindgen(method, js_name = held)]
    fn js_held(this: &ScreenHost, node: &str) -> JsValue;
}

impl ScreenHost {
    pub fn held(&self, node: &str) -> Option<Display> {
        let share = self.js_held(node);
        let video = get(&share, "video");
        video.is_object().then(|| Display {
            stream: Camera {
                n: bridge::number(&video, "video"),
                width: num(&video, "videoWidth") as u32,
                height: num(&video, "videoHeight") as u32,
            },
            surface: text(&share, "surface"),
            audio: on(&share, "audio"),
        })
    }
}
