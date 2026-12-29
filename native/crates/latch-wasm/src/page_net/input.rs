//! The pointer, keys, motion sensors, location and game controllers (`host/input.ts`).

use super::js::{get, items, num, numbers, on, text};
use js_sys::Array;
use latch_core::input::{KeyEvent, PointerState};
use latch_core::net::{Gamepad, GeoEvent, GeoFix, MotionEvent};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type InputHost;

    #[wasm_bindgen(method, js_name = pointer)]
    fn js_pointer(this: &InputHost, page: bool) -> JsValue;
    #[wasm_bindgen(method, js_name = holdPagePointer)]
    pub fn hold_page_pointer(this: &InputHost, hold: bool);
    #[wasm_bindgen(method, js_name = keyEvents)]
    fn js_key_events(this: &InputHost) -> Array;
    #[wasm_bindgen(method, js_name = motionEvents)]
    fn js_motion_events(this: &InputHost) -> Array;
    #[wasm_bindgen(method, js_name = motionPermission)]
    pub fn motion_permission(this: &InputHost) -> String;
    #[wasm_bindgen(method, js_name = geoWatch)]
    pub fn geo_watch(this: &InputHost, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32>;
    #[wasm_bindgen(method, js_name = geoClear)]
    pub fn geo_clear(this: &InputHost, watch: u32);
    #[wasm_bindgen(method, js_name = geoEvents)]
    fn js_geo_events(this: &InputHost, watch: u32) -> Array;
    #[wasm_bindgen(method, catch, js_name = gamepads)]
    fn js_gamepads(this: &InputHost) -> Result<Array, JsValue>;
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
        touches: items(&get(p, "touches"))
            .map(|t| {
                let t = Array::from(&t);
                [t.get(0).as_f64().unwrap_or(0.0), t.get(1).as_f64().unwrap_or(0.0)]
            })
            .collect(),
    }
}

impl InputHost {
    pub fn pointer(&self, page: bool) -> PointerState {
        pointer_state(&self.js_pointer(page))
    }

    /// `[what, key]` each.
    pub fn key_events(&self) -> Vec<KeyEvent> {
        self.js_key_events()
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

    pub fn motion_events(&self) -> Vec<MotionEvent> {
        self.js_motion_events()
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

    /// A fix as its readings, an error as its code.
    pub fn geo_events(&self, watch: u32) -> Vec<GeoEvent> {
        self.js_geo_events(watch)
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

    /// None where the browser refuses the list (a page not allowed game controllers).
    pub fn gamepads(&self) -> Vec<Option<Gamepad>> {
        let Ok(pads) = self.js_gamepads() else { return Vec::new() };
        pads.iter()
            .map(|p| {
                p.is_object().then(|| Gamepad {
                    id: text(&p, "id"),
                    connected: on(&p, "connected"),
                    buttons: numbers(&get(&p, "buttons")),
                    axes: numbers(&get(&p, "axes")),
                })
            })
            .collect()
    }
}
