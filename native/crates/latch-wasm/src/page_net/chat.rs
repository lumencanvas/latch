//! Replies from language models (`host/chat.ts`).

use super::js::{get, items, on, text};
use crate::bridge::to_js;
use js_sys::Array;
use latch_core::net::{ChatStep, GpuLlm, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type ChatHost;

    #[wasm_bindgen(method, js_name = steps)]
    fn js_steps(this: &ChatHost, reply: f64) -> Array;
    #[wasm_bindgen(method, js_name = abort)]
    fn js_abort(this: &ChatHost, reply: f64);
    #[wasm_bindgen(method, js_name = hasBuiltIn)]
    pub fn has_built_in(this: &ChatHost) -> bool;
    #[wasm_bindgen(method, js_name = builtIn)]
    fn js_built_in(this: &ChatHost, messages: &JsValue, opts: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = gpuStart)]
    fn js_gpu_start(this: &ChatHost, node: &str, request: &JsValue);
    #[wasm_bindgen(method, js_name = gpu)]
    fn js_gpu(this: &ChatHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = gpuInterrupt)]
    pub fn gpu_interrupt(this: &ChatHost, node: &str);
    #[wasm_bindgen(method, js_name = gpuContext)]
    pub fn gpu_context(this: &ChatHost, model: &str) -> f64;
}

impl ChatHost {
    pub fn steps(&self, reply: Ticket) -> Vec<ChatStep> {
        items(&self.js_steps(reply as f64))
            .map(|s| match (get(&s, "text").as_string(), get(&s, "failed").as_string()) {
                (Some(text), _) => ChatStep::Text(text),
                (_, Some(message)) if !on(&s, "ended") => ChatStep::Failed(message),
                _ => ChatStep::End,
            })
            .collect()
    }

    pub fn abort(&self, reply: Ticket) {
        self.js_abort(reply as f64);
    }

    pub fn built_in(&self, messages: &Value, opts: &Value) -> Ticket {
        self.js_built_in(&to_js(messages), &to_js(opts)) as Ticket
    }

    pub fn gpu_start(&self, node: &str, request: &Value) {
        self.js_gpu_start(node, &to_js(request));
    }

    pub fn gpu(&self, node: &str) -> GpuLlm {
        let state = self.js_gpu(node);
        GpuLlm { status: text(&state, "status"), text: text(&state, "text"), error: get(&state, "error").as_string() }
    }
}
