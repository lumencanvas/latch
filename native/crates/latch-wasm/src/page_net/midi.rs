//! The page's MIDI (`host/midi.ts`).

use super::js::{get, items, num, on, text};
use js_sys::{Array, Uint8Array};
use latch_core::net::{MidiEvent, MidiPort, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type MidiHost;

    #[wasm_bindgen(method)]
    pub fn supported(this: &MidiHost) -> bool;
    #[wasm_bindgen(method)]
    pub fn request(this: &MidiHost);
    #[wasm_bindgen(method, getter, js_name = refusedAt)]
    pub fn refused_at(this: &MidiHost) -> Option<f64>;
    #[wasm_bindgen(method, js_name = subscribe)]
    fn js_subscribe(this: &MidiHost, device: JsValue) -> f64;
    #[wasm_bindgen(method, js_name = ports)]
    fn js_ports(this: &MidiHost) -> Array;
    #[wasm_bindgen(method, js_name = events)]
    fn js_events(this: &MidiHost, subscriber: f64) -> Array;
    #[wasm_bindgen(method, js_name = unsubscribe)]
    fn js_unsubscribe(this: &MidiHost, subscriber: f64);
    #[wasm_bindgen(method, js_name = send)]
    fn js_send(this: &MidiHost, id: &str, bytes: Uint8Array, at: Option<f64>);
    #[wasm_bindgen(method)]
    pub fn clear(this: &MidiHost, id: &str) -> bool;
}

fn port(p: &JsValue) -> MidiPort {
    MidiPort {
        id: text(p, "id"),
        name: text(p, "name"),
        input: on(p, "input"),
        connected: on(p, "connected"),
        serial: num(p, "serial") as u64,
    }
}

fn event(e: &JsValue) -> MidiEvent {
    let plugged = get(e, "plug");
    if plugged.is_object() {
        return MidiEvent::Plug(port(&plugged));
    }
    if let Some(id) = get(e, "unplug").as_string() {
        return MidiEvent::Unplug(id);
    }
    if let Some(name) = get(e, "refused").as_string() {
        return MidiEvent::Refused { name, message: text(e, "message") };
    }
    if on(e, "ready") {
        return MidiEvent::Ready;
    }
    MidiEvent::Message {
        id: text(e, "id"),
        bytes: Uint8Array::from(get(e, "message")).to_vec(),
        time_stamp: num(e, "at"),
    }
}

impl MidiHost {
    pub fn subscribe(&self, device: Option<&str>) -> (Ticket, Vec<MidiPort>) {
        let subscriber = self.js_subscribe(device.map_or(JsValue::NULL, JsValue::from_str));
        (subscriber as Ticket, items(&self.js_ports()).map(|p| port(&p)).collect())
    }

    pub fn events(&self, subscriber: Ticket) -> Vec<MidiEvent> {
        items(&self.js_events(subscriber as f64)).map(|e| event(&e)).collect()
    }

    pub fn unsubscribe(&self, subscriber: Ticket) {
        self.js_unsubscribe(subscriber as f64);
    }

    pub fn send(&self, id: &str, bytes: &[u8], at: Option<f64>) {
        self.js_send(id, Uint8Array::from(bytes), at);
    }
}
