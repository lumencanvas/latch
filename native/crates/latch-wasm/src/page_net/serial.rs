//! Serial ports (`host/serial.ts`).

use super::js::{get, items, num, text};
use js_sys::{Array, Uint8Array};
use latch_core::net::{SerialEvent, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type SerialHost;

    #[wasm_bindgen(method)]
    pub fn supported(this: &SerialHost) -> bool;
    #[wasm_bindgen(method, js_name = open)]
    fn js_open(this: &SerialHost, baud: f64) -> f64;
    #[wasm_bindgen(method, js_name = chosen)]
    fn js_chosen(this: &SerialHost, node: &str) -> Option<f64>;
    #[wasm_bindgen(method, js_name = openChosen)]
    fn js_open_chosen(this: &SerialHost, port: f64, baud: f64) -> f64;
    #[wasm_bindgen(method, js_name = opened)]
    fn js_opened(this: &SerialHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = dropOpen)]
    fn js_drop_open(this: &SerialHost, ticket: f64);
    #[wasm_bindgen(method, js_name = read)]
    fn js_read(this: &SerialHost, port: f64) -> Array;
    #[wasm_bindgen(method, js_name = write)]
    fn js_write(this: &SerialHost, port: f64, bytes: Uint8Array) -> f64;
    #[wasm_bindgen(method, js_name = written)]
    fn js_written(this: &SerialHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = close)]
    fn js_close(this: &SerialHost, port: f64);
}

impl SerialHost {
    pub fn open(&self, baud: f64) -> Ticket {
        self.js_open(baud) as Ticket
    }

    pub fn chosen(&self, node: &str) -> Option<u64> {
        self.js_chosen(node).map(|n| n as u64)
    }

    pub fn open_chosen(&self, port: u64, baud: f64) -> Ticket {
        self.js_open_chosen(port as f64, baud) as Ticket
    }

    pub fn opened(&self, ticket: Ticket) -> Option<Result<Ticket, String>> {
        let o = self.js_opened(ticket as f64);
        o.is_object().then(|| get(&o, "failed").as_string().map_or_else(|| Ok(num(&o, "port") as Ticket), Err))
    }

    pub fn drop_open(&self, ticket: Ticket) {
        self.js_drop_open(ticket as f64);
    }

    pub fn read(&self, port: Ticket) -> Vec<SerialEvent> {
        items(&self.js_read(port as f64))
            .map(|e| match get(&e, "bytes") {
                bytes if bytes.is_object() => SerialEvent::Data(Uint8Array::from(bytes).to_vec()),
                _ => SerialEvent::End(get(&e, "name").as_string().map(|name| (name, text(&e, "message")))),
            })
            .collect()
    }

    pub fn write(&self, port: Ticket, bytes: &[u8]) -> Ticket {
        self.js_write(port as f64, Uint8Array::from(bytes)) as Ticket
    }

    pub fn written(&self, ticket: Ticket) -> Option<Result<(), String>> {
        let w = self.js_written(ticket as f64);
        w.is_object().then(|| get(&w, "failed").as_string().map_or(Ok(()), Err))
    }

    pub fn close(&self, port: Ticket) {
        self.js_close(port as f64);
    }
}
