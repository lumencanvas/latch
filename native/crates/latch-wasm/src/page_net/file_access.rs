//! The files File Open reads and Save File writes (`host/fileAccess.ts`).

use super::js::{get, num, text};
use crate::bridge::{to_js, to_value};
use latch_core::host::{FileService, OpenFile};
use latch_core::net::Ticket;
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type FileAccessHost;

    #[wasm_bindgen(method, js_name = opened)]
    fn js_opened(this: &FileAccessHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = reload)]
    fn js_reload(this: &FileAccessHost, node: &str);
    #[wasm_bindgen(method, js_name = remember)]
    fn js_remember(this: &FileAccessHost, node: &str, data: &JsValue, file_name: &str, format: &str);
    #[wasm_bindgen(method, js_name = target)]
    fn js_target(this: &FileAccessHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = save)]
    fn js_save(this: &FileAccessHost, node: &str, file_name: &str) -> f64;
    #[wasm_bindgen(method, js_name = saved)]
    fn js_saved(this: &FileAccessHost, ticket: f64) -> JsValue;
}

/// Held as the nodes' [`FileService`].
pub struct PageFiles(pub FileAccessHost);

// As `PageNet` is: a page's wasm has one thread.
unsafe impl Send for PageFiles {}

impl FileService for PageFiles {
    fn opened(&mut self, node: &str) -> Option<(u64, Option<String>)> {
        let file = self.0.js_opened(node);
        file.is_object().then(|| (num(&file, "version") as u64, get(&file, "error").as_string()))
    }

    fn file(&mut self, node: &str) -> Option<OpenFile> {
        let file = self.0.js_opened(node);
        file.is_object().then(|| OpenFile {
            name: text(&file, "name"),
            size: num(&file, "size"),
            text: text(&file, "text"),
            json: to_value(&get(&file, "json")),
            bytes: to_value(&get(&file, "bytes")),
            url: text(&file, "url"),
        })
    }

    fn reload(&mut self, node: &str) {
        self.0.js_reload(node);
    }

    fn remember(&mut self, node: &str, data: Option<&Value>, file_name: &str, format: &str) {
        self.0.js_remember(node, &data.map_or(JsValue::UNDEFINED, to_js), file_name, format);
    }

    fn target(&mut self, node: &str) -> Result<String, bool> {
        let target = self.0.js_target(node);
        target.as_string().ok_or_else(|| target.is_truthy())
    }

    fn save(&mut self, node: &str, file_name: &str) -> Ticket {
        self.0.js_save(node, file_name) as Ticket
    }

    fn saved(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        let ended = self.0.js_saved(ticket as f64);
        ended.is_object().then(|| get(&ended, "failed").as_string().map_or(Ok(()), Err))
    }
}
