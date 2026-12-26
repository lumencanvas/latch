//! The page as the nodes' host: [`Net`] by calling the object the page gives
//! (`src/renderer/engine/hybrid/pageHost.ts`), whose methods call the services the TypeScript
//! nodes call. One method here for each of `Net`'s the browser's nodes make; the rest keep
//! `Net`'s defaults (a host without that service), so a node moves into [`crate::nodes`] only
//! with its calls here.

use crate::bridge;
use js_sys::{Array, Reflect};
use latch_core::input::{KeyEvent, PointerState};
use latch_core::net::{
    Connection, Fetched, GeoEvent, GeoFix, Listener, Message, MotionEvent, Net, Request, Settled, SharedStore,
    SocketEvent, StoreEntry, Ticket,
};
use latch_value::Value;
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// `PageHost` (pageHost.ts).
    pub type PageHost;

    #[wasm_bindgen(method)]
    fn pointer(this: &PageHost, page: bool) -> JsValue;
    #[wasm_bindgen(method, js_name = holdPagePointer)]
    fn hold_page_pointer(this: &PageHost, hold: bool);
    #[wasm_bindgen(method, js_name = keyEvents)]
    fn key_events(this: &PageHost) -> Array;
    #[wasm_bindgen(method, js_name = motionEvents)]
    fn motion_events(this: &PageHost) -> Array;
    #[wasm_bindgen(method, js_name = motionPermission)]
    fn motion_permission(this: &PageHost) -> String;
    #[wasm_bindgen(method, js_name = geoWatch)]
    fn geo_watch(this: &PageHost, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32>;
    #[wasm_bindgen(method, js_name = geoClear)]
    fn geo_clear(this: &PageHost, watch: u32);
    #[wasm_bindgen(method, js_name = geoEvents)]
    fn geo_events(this: &PageHost, watch: u32) -> Array;
    #[wasm_bindgen(method, js_name = storeRead)]
    fn store_read(this: &PageHost, scope: &str, key: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = storeWrite)]
    fn store_write(this: &PageHost, scope: &str, key: &str, value: &JsValue) -> Option<String>;
    #[wasm_bindgen(method, js_name = storeClear)]
    fn store_clear(this: &PageHost, scope: &str, key: &str);
    #[wasm_bindgen(method, js_name = storeReload)]
    fn store_reload(this: &PageHost, scope: &str, key: &str);
}

/// The page, held as the engine's [`Net`].
pub struct PageNet {
    host: PageHost,
    /// Store's lists and objects as last given, by name: the page's, and the engine's of it. The
    /// same one next frame is then the same value down a wire, and isn't copied again.
    stored: HashMap<(String, String), (JsValue, Value)>,
}

/// Names whose value is kept in both forms; past this they start over.
const MAX_STORED: usize = 500;

// `Net` is `Send` for hosts with threads. A page's wasm has one: this build is without shared
// memory, so a worker can't have this one's objects.
#[cfg(all(target_arch = "wasm32", not(target_feature = "atomics")))]
unsafe impl Send for PageNet {}
#[cfg(not(target_arch = "wasm32"))]
unsafe impl Send for PageNet {}

impl PageNet {
    pub fn new(host: PageHost) -> PageNet {
        PageNet { host, stored: HashMap::new() }
    }
}

fn get(o: &JsValue, k: &str) -> JsValue {
    Reflect::get(o, &JsValue::from_str(k)).unwrap_or(JsValue::UNDEFINED)
}

fn num(o: &JsValue, k: &str) -> f64 {
    get(o, k).as_f64().unwrap_or(0.0)
}

fn text(o: &JsValue, k: &str) -> String {
    get(o, k).as_string().unwrap_or_default()
}

fn on(o: &JsValue, k: &str) -> bool {
    get(o, k).as_bool().unwrap_or(false)
}

/// Three readings, each a number or null; null for none of them.
fn three(v: &JsValue) -> Option<[Option<f64>; 3]> {
    v.is_object().then(|| {
        let a = Array::from(v);
        [a.get(0).as_f64(), a.get(1).as_f64(), a.get(2).as_f64()]
    })
}

fn pointer_state(p: &JsValue) -> PointerState {
    PointerState {
        x: num(p, "x"),
        y: num(p, "y"),
        drag_x: num(p, "dragX"),
        drag_y: num(p, "dragY"),
        click_x: num(p, "clickX"),
        click_y: num(p, "clickY"),
        down: on(p, "down"),
        buttons: num(p, "buttons"),
        pressure: num(p, "pressure"),
        tilt_x: num(p, "tiltX"),
        tilt_y: num(p, "tiltY"),
        pointer_type: text(p, "pointerType"),
        inside: on(p, "inside"),
        area: text(p, "area"),
        wheel: num(p, "wheel"),
        presses: num(p, "presses"),
        touches: Array::from(&get(p, "touches"))
            .iter()
            .map(|t| {
                let t = Array::from(&t);
                [t.get(0).as_f64().unwrap_or(0.0), t.get(1).as_f64().unwrap_or(0.0)]
            })
            .collect(),
    }
}

/// Does it hold something of the page's by handle (a Blob)? Handles are let go when unused.
fn holds_handle(v: &Value) -> bool {
    match v {
        Value::Opaque(_) => true,
        Value::Array(a) => a.iter().any(holds_handle),
        Value::Object(o) => o.values().any(holds_handle),
        _ => false,
    }
}

impl PageNet {
    fn keep(&mut self, scope: &str, key: &str, js: &JsValue, value: &Value) {
        if !js.is_object() || holds_handle(value) {
            return;
        }
        if self.stored.len() >= MAX_STORED {
            self.stored.clear();
        }
        self.stored.insert((scope.to_owned(), key.to_owned()), (js.clone(), value.clone()));
    }
}

impl SharedStore for PageNet {
    fn read(&mut self, scope: &str, key: &str) -> StoreEntry {
        let e = self.host.store_read(scope, key);
        let js = get(&e, "value");
        let known = js
            .is_object()
            .then(|| self.stored.get(&(scope.to_owned(), key.to_owned())))
            .flatten()
            .filter(|(was, _)| *was == js)
            .map(|(_, v)| v.clone());
        let value = known.unwrap_or_else(|| {
            let v = bridge::to_value(&js);
            self.keep(scope, key, &js, &v);
            v
        });
        StoreEntry { value, exists: on(&e, "exists"), loaded: on(&e, "loaded"), version: num(&e, "version") }
    }

    fn write(&mut self, scope: &str, key: &str, value: &Value) -> Option<String> {
        let js = bridge::to_js(value);
        let refused = self.host.store_write(scope, key, &js);
        if refused.is_none() {
            self.keep(scope, key, &js, value);
        }
        refused
    }

    fn clear(&mut self, scope: &str, key: &str) {
        self.host.store_clear(scope, key);
    }

    fn reload(&mut self, scope: &str, key: &str) {
        self.host.store_reload(scope, key);
    }
}

impl Net for PageNet {
    fn store_shared(&mut self) -> Option<&mut dyn SharedStore> {
        Some(self)
    }

    fn pointer(&mut self) -> PointerState {
        pointer_state(&self.host.pointer(false))
    }

    fn page_pointer(&mut self) -> PointerState {
        pointer_state(&self.host.pointer(true))
    }

    fn hold_page_pointer(&mut self, hold: bool) {
        self.host.hold_page_pointer(hold);
    }

    /// `[what, key]` each.
    fn key_events(&mut self) -> Vec<KeyEvent> {
        self.host
            .key_events()
            .iter()
            .map(|e| {
                let e = Array::from(&e);
                let key = e.get(1).as_string().unwrap_or_default();
                match e.get(0).as_string().as_deref() {
                    Some("down") => KeyEvent::Down(key),
                    Some("up") => KeyEvent::Up(key),
                    _ => KeyEvent::Blur,
                }
            })
            .collect()
    }

    fn motion_events(&mut self) -> Vec<MotionEvent> {
        self.host
            .motion_events()
            .iter()
            .map(|e| {
                if text(&e, "type") == "orientation" {
                    let n = |k| get(&e, k).as_f64();
                    MotionEvent::Orientation {
                        alpha: n("alpha"),
                        beta: n("beta"),
                        gamma: n("gamma"),
                        compass: n("compass"),
                    }
                } else {
                    MotionEvent::Motion {
                        acceleration: three(&get(&e, "acceleration")),
                        gravity: three(&get(&e, "gravity")),
                        rotation: three(&get(&e, "rotation")),
                    }
                }
            })
            .collect()
    }

    fn motion_permission(&mut self) -> String {
        self.host.motion_permission()
    }

    fn geo_watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        self.host.geo_watch(precise, maximum_age, timeout)
    }

    fn geo_clear(&mut self, watch: u32) {
        self.host.geo_clear(watch);
    }

    /// A fix as its readings, an error as its code.
    fn geo_events(&mut self, watch: u32) -> Vec<GeoEvent> {
        self.host
            .geo_events(watch)
            .iter()
            .map(|e| match e.as_f64() {
                Some(code) => GeoEvent::Error(code as u32),
                None => GeoEvent::Fix(GeoFix {
                    latitude: num(&e, "latitude"),
                    longitude: num(&e, "longitude"),
                    accuracy: num(&e, "accuracy"),
                    altitude: get(&e, "altitude").as_f64(),
                    speed: get(&e, "speed").as_f64(),
                }),
            })
            .collect()
    }

    // Connections, fetches and sockets: no node of the browser's asks for one yet.
    fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
        None
    }
    fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
        None
    }
    fn take(&mut self, _listener: Listener) -> Vec<Message> {
        Vec::new()
    }
    fn unlisten(&mut self, _listener: Listener) {}
    fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
        None
    }
    fn fetch(&mut self, _request: Request) -> Ticket {
        0
    }
    fn fetched(&mut self, _ticket: Ticket) -> Option<Fetched> {
        None
    }
    fn cancel(&mut self, _ticket: Ticket) {}
    fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        None
    }
    fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
        0
    }
    fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
        Vec::new()
    }
    fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
    fn socket_close(&mut self, _socket: Ticket) {}
}
