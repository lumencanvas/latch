//! Still pictures (`host/pictures.ts`). A picture is the page's `<img>`, by its handle's number.

use super::js::{get, num};
use crate::bridge;
use latch_core::net::{Picture, PictureLoad, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type PicturesHost;

    #[wasm_bindgen(method, js_name = load)]
    fn js_load(this: &PicturesHost, url: &str, cross_origin: Option<&str>) -> f64;
    #[wasm_bindgen(method, js_name = take)]
    fn js_take(this: &PicturesHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = cancel)]
    fn js_cancel(this: &PicturesHost, ticket: f64);
    #[wasm_bindgen(method, js_name = decode)]
    fn js_decode(this: &PicturesHost, kind: &str, bytes: &[u8]) -> f64;
    #[wasm_bindgen(method, js_name = decoded)]
    fn js_decoded(this: &PicturesHost, ticket: f64) -> JsValue;
}

impl PicturesHost {
    pub fn load(&self, url: &str, cross_origin: Option<&str>) -> Ticket {
        self.js_load(url, cross_origin) as Ticket
    }

    pub fn loaded(&self, ticket: Ticket) -> Option<PictureLoad> {
        let answer = self.js_take(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        let image = get(&answer, "image");
        Some(if image.is_object() {
            PictureLoad::Loaded(Picture {
                n: bridge::number(&image, "image"),
                width: num(&image, "naturalWidth") as u32,
                height: num(&image, "naturalHeight") as u32,
            })
        } else {
            PictureLoad::Failed
        })
    }

    pub fn cancel(&self, ticket: Ticket) {
        self.js_cancel(ticket as f64);
    }

    pub fn decode(&self, kind: &str, bytes: &[u8]) -> Ticket {
        self.js_decode(kind, bytes) as Ticket
    }

    /// The bitmap, or none for bytes that aren't a picture.
    pub fn decoded(&self, ticket: Ticket) -> Option<Option<Picture>> {
        let answer = self.js_decoded(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        let bitmap = get(&answer, "bitmap");
        Some(bitmap.is_object().then(|| Picture {
            n: bridge::number(&bitmap, "bitmap"),
            width: num(&bitmap, "width") as u32,
            height: num(&bitmap, "height") as u32,
        }))
    }
}
