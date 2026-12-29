//! Serial ports a node holds across Stop and Play (`host/heldPorts.ts`).

use super::js::{get, items, num, on};
use crate::bridge::to_js;
use js_sys::Uint8Array;
use latch_core::net::{SerialIo, SerialPortInfo, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type HeldPorts;

    #[wasm_bindgen(method, js_name = list)]
    fn js_list(this: &HeldPorts) -> f64;
    #[wasm_bindgen(method, js_name = listed)]
    fn js_listed(this: &HeldPorts, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = info)]
    fn js_info(this: &HeldPorts, port: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = open)]
    fn js_open(this: &HeldPorts, port: f64, options: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = hasSignals)]
    fn js_has_signals(this: &HeldPorts, port: f64) -> bool;
    #[wasm_bindgen(method, js_name = write)]
    fn js_write(this: &HeldPorts, port: f64, bytes: Uint8Array, after_break: bool) -> f64;
    #[wasm_bindgen(method, js_name = flush)]
    fn js_flush(this: &HeldPorts, port: f64) -> f64;
    #[wasm_bindgen(method, js_name = abort)]
    fn js_abort(this: &HeldPorts, port: f64);
    #[wasm_bindgen(method, js_name = close)]
    fn js_close(this: &HeldPorts, port: f64) -> f64;
    #[wasm_bindgen(method, js_name = ended)]
    fn js_ended(this: &HeldPorts, ticket: f64) -> JsValue;
    #[wasm_bindgen(method)]
    pub fn kiosk(this: &HeldPorts) -> bool;
}

fn info(p: &JsValue) -> SerialPortInfo {
    let usb = get(p, "vendor").as_f64().map(|v| (v as u16, get(p, "product").as_f64().unwrap_or(0.0) as u16));
    SerialPortInfo { port: num(p, "port") as u64, usb, open: on(p, "open") }
}

impl HeldPorts {
    pub fn list(&self) -> Ticket {
        self.js_list() as Ticket
    }

    pub fn listed(&self, ticket: Ticket) -> Option<Vec<SerialPortInfo>> {
        let l = self.js_listed(ticket as f64);
        l.is_object().then(|| items(&get(&l, "ports")).map(|p| info(&p)).collect())
    }

    pub fn usb(&self, port: u64) -> Option<(u16, u16)> {
        info(&self.js_info(port as f64)).usb
    }

    pub fn open(&self, port: u64, options: &Value) -> SerialIo {
        SerialIo::Pending(self.js_open(port as f64, &to_js(options)) as Ticket)
    }

    pub fn has_signals(&self, port: u64) -> bool {
        self.js_has_signals(port as f64)
    }

    pub fn write(&self, port: u64, bytes: &[u8], after_break: bool) -> SerialIo {
        SerialIo::Pending(self.js_write(port as f64, Uint8Array::from(bytes), after_break) as Ticket)
    }

    pub fn flush(&self, port: u64) -> SerialIo {
        SerialIo::Pending(self.js_flush(port as f64) as Ticket)
    }

    pub fn abort(&self, port: u64) {
        self.js_abort(port as f64);
    }

    pub fn close(&self, port: u64) -> SerialIo {
        SerialIo::Pending(self.js_close(port as f64) as Ticket)
    }

    pub fn ended(&self, ticket: Ticket) -> Option<Result<(), String>> {
        let e = self.js_ended(ticket as f64);
        e.is_object().then(|| get(&e, "failed").as_string().map_or(Ok(()), Err))
    }
}
