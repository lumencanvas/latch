//! The asset library, downloads and `blob:` URLs (`host/files.ts`).

use super::js::get;
use js_sys::Uint8Array;
use latch_core::net::Ticket;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type FilesHost;

    #[wasm_bindgen(method, js_name = assetAsk)]
    fn js_asset_ask(this: &FilesHost, id: &str) -> f64;
    #[wasm_bindgen(method, js_name = assetTake)]
    fn js_asset_take(this: &FilesHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = save)]
    fn js_save(this: &FilesHost, name: &str, bytes: Uint8Array);
    #[wasm_bindgen(method, js_name = objectUrl)]
    pub fn object_url(this: &FilesHost, blob: &JsValue) -> String;
    #[wasm_bindgen(method, js_name = objectUrlRevoke)]
    pub fn object_url_revoke(this: &FilesHost, url: &str);
}

impl FilesHost {
    pub fn asset_ask(&self, id: &str) -> Ticket {
        self.js_asset_ask(id) as Ticket
    }

    pub fn asset_answer(&self, ticket: Ticket) -> Option<Option<String>> {
        let answer = self.js_asset_take(ticket as f64);
        answer.is_object().then(|| get(&answer, "url").as_string())
    }

    pub fn save(&self, name: &str, bytes: &[u8]) {
        self.js_save(name, Uint8Array::from(bytes));
    }
}
