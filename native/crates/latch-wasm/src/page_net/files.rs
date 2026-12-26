//! The asset library, downloads and `blob:` URLs (`host/files.ts`).

use super::js::{get, items, text};
use js_sys::Uint8Array;
use latch_core::net::{PickedFolder, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type FilesHost;

    #[wasm_bindgen(method, js_name = assetAsk)]
    fn js_asset_ask(this: &FilesHost, id: &str) -> f64;
    #[wasm_bindgen(method, js_name = assetTake)]
    fn js_asset_take(this: &FilesHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = assetAdd)]
    fn js_asset_add(this: &FilesHost, name: &str, mime: &str, bytes: Uint8Array) -> f64;
    #[wasm_bindgen(method, js_name = takeAdded)]
    fn js_take_added(this: &FilesHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = pickedFolder)]
    fn js_picked_folder(this: &FilesHost, node: &str) -> JsValue;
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

    pub fn asset_add(&self, name: &str, mime: &str, bytes: &[u8]) -> Ticket {
        self.js_asset_add(name, mime, Uint8Array::from(bytes)) as Ticket
    }

    pub fn asset_added(&self, ticket: Ticket) -> Option<Result<String, String>> {
        let answer = self.js_take_added(ticket as f64);
        answer.is_object().then(|| get(&answer, "failed").as_string().map_or_else(|| Ok(text(&answer, "id")), Err))
    }

    pub fn folder_picked(&self, node: &str) -> Option<PickedFolder> {
        let folder = self.js_picked_folder(node);
        folder.is_object().then(|| PickedFolder {
            source: text(&folder, "source"),
            sfz: items(&get(&folder, "sfz")).filter_map(|p| p.as_string()).collect(),
        })
    }

    pub fn save(&self, name: &str, bytes: &[u8]) {
        self.js_save(name, Uint8Array::from(bytes));
    }
}
