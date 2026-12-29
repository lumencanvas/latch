//! Stream Decks (`host/deck.ts`).

use super::js::{get, items, num, on, pair, text};
use js_sys::{Array, Uint8Array};
use latch_core::net::{DeckEvent, DeckInfo, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type DeckHost;

    #[wasm_bindgen(method)]
    pub fn supported(this: &DeckHost) -> bool;
    #[wasm_bindgen(method, js_name = held)]
    fn js_held(this: &DeckHost, node: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = events)]
    fn js_events(this: &DeckHost, deck: f64) -> Array;
    #[wasm_bindgen(method, js_name = fillKey)]
    fn js_fill_key(this: &DeckHost, deck: f64, key: u32, r: f64, g: f64, b: f64) -> f64;
    #[wasm_bindgen(method, js_name = fillPanel)]
    fn js_fill_panel(this: &DeckHost, deck: f64, rgba: Uint8Array) -> f64;
    #[wasm_bindgen(method, js_name = clear)]
    fn js_clear(this: &DeckHost, deck: f64) -> f64;
    #[wasm_bindgen(method, js_name = done)]
    fn js_done(this: &DeckHost, ticket: f64) -> JsValue;
}

fn button(b: &JsValue) -> (u32, bool) {
    let b = Array::from(b);
    (b.get(0).as_f64().unwrap_or(0.0) as u32, b.get(1).is_truthy())
}

fn event(e: &JsValue) -> DeckEvent {
    if let Some(message) = get(e, "failed").as_string() {
        return DeckEvent::Error(message);
    }
    let key = num(e, "key") as u32;
    if on(e, "down") { DeckEvent::Down(key) } else { DeckEvent::Up(key) }
}

impl DeckHost {
    pub fn held(&self, node: &str) -> Option<DeckInfo> {
        let deck = self.js_held(node);
        deck.is_object().then(|| DeckInfo {
            handle: num(&deck, "handle") as u64,
            model: text(&deck, "model"),
            buttons: items(&get(&deck, "buttons")).map(|b| button(&b)).collect(),
            panel: pair(&get(&deck, "panel")).map(|(w, h)| (w as u32, h as u32)),
        })
    }

    pub fn events(&self, deck: u64) -> Vec<DeckEvent> {
        items(&self.js_events(deck as f64)).map(|e| event(&e)).collect()
    }

    pub fn fill_key(&self, deck: u64, key: u32, [r, g, b]: [f64; 3]) -> Ticket {
        self.js_fill_key(deck as f64, key, r, g, b) as Ticket
    }

    pub fn fill_panel(&self, deck: u64, rgba: &[u8]) -> Ticket {
        self.js_fill_panel(deck as f64, Uint8Array::from(rgba)) as Ticket
    }

    pub fn clear(&self, deck: u64) -> Ticket {
        self.js_clear(deck as f64) as Ticket
    }

    pub fn done(&self, ticket: Ticket) -> Option<Result<(), String>> {
        let ended = self.js_done(ticket as f64);
        ended.is_object().then(|| get(&ended, "failed").as_string().map_or(Ok(()), Err))
    }
}
