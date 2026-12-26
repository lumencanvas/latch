//! Requests (`host/fetch.ts`).

use super::js::{get, num, on, text};
use crate::bridge::to_js;
use js_sys::{Object, Reflect, Uint8Array};
use latch_core::net::{Fetched, Request, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type FetchHost;

    #[wasm_bindgen(method)]
    fn send(this: &FetchHost, url: &str, init: &Object, timeout: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = sendFolderFile)]
    fn send_folder_file(this: &FetchHost, source: &str, path: &str) -> f64;
    #[wasm_bindgen(method, js_name = take)]
    fn js_take(this: &FetchHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = cancel)]
    fn js_cancel(this: &FetchHost, ticket: f64);
}

impl FetchHost {
    /// What the node left out stays out of `init`.
    pub fn fetch(&self, request: &Request) -> Ticket {
        let init = Object::new();
        let set = |k: &str, v: &Value| {
            if !matches!(v, Value::Undefined) {
                let _ = Reflect::set(&init, &k.into(), &to_js(v));
            }
        };
        set("method", &request.method);
        set("headers", &request.headers);
        if let Some(body) = &request.body {
            set("body", &Value::from(body.as_str()));
        }
        self.send(&request.url, &init, &to_js(&request.timeout)) as Ticket
    }

    pub fn folder_file(&self, source: &str, path: &str) -> Option<Ticket> {
        let ticket = self.send_folder_file(source, path);
        (ticket > 0.0).then_some(ticket as Ticket)
    }

    pub fn fetched(&self, ticket: Ticket) -> Option<Fetched> {
        let answer = self.js_take(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        Some(if on(&answer, "timedOut") {
            Fetched::TimedOut
        } else if let Some(message) = get(&answer, "failed").as_string() {
            Fetched::Failed(message)
        } else {
            Fetched::Response {
                status: num(&answer, "status"),
                content_type: text(&answer, "type"),
                body: Uint8Array::from(get(&answer, "body")).to_vec(),
            }
        })
    }

    pub fn cancel(&self, ticket: Ticket) {
        self.js_cancel(ticket as f64);
    }
}
