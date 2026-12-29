//! Sockets a node opens itself (`host/sockets.ts`).

use super::js::{get, items, message, on};
use js_sys::{Array, Uint8Array};
use latch_core::net::{SocketEvent, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type SocketsHost;

    #[wasm_bindgen(method, catch, js_name = connect)]
    fn js_connect(this: &SocketsHost, url: &str, protocol: Option<&str>) -> Result<f64, JsValue>;
    #[wasm_bindgen(method, js_name = events)]
    fn js_events(this: &SocketsHost, socket: f64) -> Array;
    #[wasm_bindgen(method, catch, js_name = send)]
    fn js_send(this: &SocketsHost, socket: f64, bytes: Uint8Array) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = close)]
    fn js_close(this: &SocketsHost, socket: f64);
}

impl SocketsHost {
    pub fn open(&self, url: &str, protocol: Option<&str>) -> Result<Ticket, String> {
        self.js_connect(url, protocol).map(|n| n as Ticket).map_err(|e| message(&e))
    }

    pub fn events(&self, socket: Ticket) -> Vec<SocketEvent> {
        items(&self.js_events(socket as f64))
            .map(|e| match get(&e, "bytes") {
                bytes if bytes.is_object() => SocketEvent::Message(Uint8Array::from(bytes).to_vec()),
                _ if on(&e, "opened") => SocketEvent::Open,
                _ if on(&e, "closed") => SocketEvent::Close,
                _ => SocketEvent::Error,
            })
            .collect()
    }

    pub fn send(&self, socket: Ticket, bytes: &[u8]) -> Result<(), String> {
        self.js_send(socket as f64, Uint8Array::from(bytes)).map_err(|e| message(&e))
    }

    pub fn close(&self, socket: Ticket) {
        self.js_close(socket as f64);
    }
}
