//! What characters remember (`host/memory.ts`).

use super::js::{get, items, text};
use latch_core::host::{self, Recalled};
use latch_core::net::Ticket;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type MemoryHost;

    #[wasm_bindgen(method, js_name = hold)]
    fn js_hold(this: &MemoryHost, node: &str, flow: &str, node_there: &str, character: &str);
    #[wasm_bindgen(method, js_name = letGo)]
    fn js_let_go(this: &MemoryHost, node: &str);
    #[wasm_bindgen(method, js_name = busy)]
    fn js_busy(this: &MemoryHost, node: &str) -> bool;
    #[wasm_bindgen(method, js_name = forget)]
    fn js_forget(this: &MemoryHost, node: &str, flow: &str, node_there: &str, character: &str);
    #[wasm_bindgen(method, js_name = recall)]
    fn js_recall(this: &MemoryHost, node: &str, said: Vec<String>) -> f64;
    #[wasm_bindgen(method, js_name = recalled)]
    fn js_recalled(this: &MemoryHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = unrecall)]
    fn js_unrecall(this: &MemoryHost, ticket: f64);
    #[wasm_bindgen(method, js_name = keep)]
    fn js_keep(this: &MemoryHost, node: &str, said: &str, reply: &str);
}

// SAFETY: the page's one thread.
unsafe impl Send for MemoryHost {}

impl host::MemoryHost for MemoryHost {
    fn hold(&mut self, node: &str, (flow, there): (&str, &str), character: &str) {
        self.js_hold(node, flow, there, character);
    }

    fn let_go(&mut self, node: &str) {
        self.js_let_go(node);
    }

    fn busy(&mut self, node: &str) -> bool {
        self.js_busy(node)
    }

    fn forget(&mut self, node: &str, (flow, there): (&str, &str), character: &str) {
        self.js_forget(node, flow, there, character);
    }

    fn recall(&mut self, node: &str, said: &[String]) -> Option<Ticket> {
        Some(self.js_recall(node, said.to_vec()) as Ticket).filter(|t| *t != 0)
    }

    fn recalled(&mut self, ticket: Ticket) -> Option<Option<Recalled>> {
        let answer = self.js_recalled(ticket as f64);
        if answer.is_undefined() {
            return None;
        }
        Some(answer.is_object().then(|| Recalled {
            lines: items(&get(&answer, "lines")).filter_map(|l| l.as_string()).collect(),
            sent: text(&answer, "sent"),
            note: text(&answer, "note"),
        }))
    }

    fn unrecall(&mut self, ticket: Ticket) {
        self.js_unrecall(ticket as f64);
    }

    fn keep(&mut self, node: &str, said: &str, reply: &str) {
        self.js_keep(node, said, reply);
    }
}
