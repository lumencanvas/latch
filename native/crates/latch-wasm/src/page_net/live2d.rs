//! The Live2D renderer (`host/live2d.ts`).

use super::js::{get, items, message, num, object, text};
use js_sys::{Array, Object, Reflect, Uint8Array};
use latch_core::net::{Live2DDrive, Live2DInfo, ModelFiles, ModelSource, Ticket};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type Live2dHost;

    #[wasm_bindgen(method)]
    pub fn canvas(this: &Live2dHost, view: u32) -> JsValue;
    #[wasm_bindgen(method)]
    pub fn play(this: &Live2dHost, view: u32, group: &str, index: Option<u32>) -> bool;
    #[wasm_bindgen(method)]
    pub fn expression(this: &Live2dHost, view: u32, name: Option<&str>);
    #[wasm_bindgen(method)]
    pub fn unload(this: &Live2dHost, view: u32);
    #[wasm_bindgen(method)]
    pub fn dispose(this: &Live2dHost, view: u32);
    #[wasm_bindgen(method, js_name = ready)]
    fn js_ready(this: &Live2dHost) -> JsValue;
    #[wasm_bindgen(method, js_name = view)]
    fn js_view(this: &Live2dHost, width: u32, height: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = load)]
    fn js_load(this: &Live2dHost, view: u32, files: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = loaded)]
    fn js_loaded(this: &Live2dHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = forget)]
    fn js_forget(this: &Live2dHost, ticket: f64);
    #[wasm_bindgen(method, catch, js_name = frame)]
    fn js_frame(this: &Live2dHost, view: u32, dt: f64, drive: &JsValue, place: &JsValue) -> Result<(), JsValue>;
}

fn strings(v: &JsValue) -> Vec<String> {
    items(v).filter_map(|s| s.as_string()).collect()
}

impl Live2dHost {
    pub fn ready(&self) -> Result<bool, String> {
        let ready = self.js_ready();
        ready.as_string().map_or_else(|| Ok(ready.is_truthy()), Err)
    }

    pub fn view(&self, width: u32, height: u32) -> Result<u32, String> {
        let made = self.js_view(width, height);
        made.as_f64().map(|n| n as u32).ok_or_else(|| made.as_string().unwrap_or_default())
    }

    pub fn load(&self, view: u32, files: &ModelFiles) -> Ticket {
        let (url, dir, entries) = match &files.source {
            ModelSource::Url(url) => (url.as_str().into(), JsValue::UNDEFINED, JsValue::UNDEFINED),
            ModelSource::Zip { dir, files } => {
                let all = Object::new();
                for (name, bytes) in files.iter() {
                    let _ = Reflect::set(&all, &name.as_str().into(), &Uint8Array::from(bytes.as_slice()));
                }
                (JsValue::UNDEFINED, dir.as_str().into(), all.into())
            }
        };
        let files = object([
            ("name", files.name.as_str().into()),
            ("settings", Uint8Array::from(files.settings.as_slice()).into()),
            ("url", url),
            ("dir", dir),
            ("entries", entries),
        ]);
        self.js_load(view, &files) as Ticket
    }

    pub fn loaded(&self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
        let info = self.js_loaded(ticket as f64);
        if !info.is_object() {
            return None;
        }
        if let Some(e) = get(&info, "failed").as_string() {
            return Some(Err(e));
        }
        Some(Ok(Live2DInfo {
            expressions: strings(&get(&info, "expressions")),
            motions: items(&get(&info, "motions")).map(|g| (text(&g, "name"), num(&g, "count") as u32)).collect(),
            parameters: strings(&get(&info, "parameters")),
            warnings: strings(&get(&info, "warnings")),
        }))
    }

    pub fn forget(&self, ticket: Ticket) {
        self.js_forget(ticket as f64);
    }

    pub fn frame(&self, view: u32, dt: f64, d: &Live2DDrive<'_>) -> Result<(), String> {
        let values: Array = d.values.iter().map(|(id, v)| Array::of2(&id.as_str().into(), &(*v).into())).collect();
        let drive = object([
            ("values", values.into()),
            ("mouth", d.mouth.into()),
            ("look", Array::of2(&d.look[0].into(), &d.look[1].into()).into()),
            ("blink", d.blink.into()),
            ("breath", d.breath.into()),
            ("idle", d.idle.into()),
        ]);
        let place = object([("zoom", d.zoom.into()), ("x", d.x.into()), ("y", d.y.into())]);
        self.js_frame(view, dt, &drive, &place).map_err(|e| message(&e))
    }
}
