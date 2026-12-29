//! ffmpeg.wasm and the files it's given (`host/ffmpeg.ts`).

use super::js::{get, items, num, numbers};
use crate::bridge::{to_js, to_value};
use js_sys::{Array, Uint8Array};
use latch_core::net::{FfmpegAnswer, Made, Media, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type FfmpegHost;

    #[wasm_bindgen(method)]
    pub fn load(this: &FfmpegHost) -> u32;
    #[wasm_bindgen(method)]
    pub fn downloaded(this: &FfmpegHost, ff: u32) -> f64;
    #[wasm_bindgen(method)]
    pub fn terminate(this: &FfmpegHost, ff: u32);
    #[wasm_bindgen(method)]
    pub fn delete(this: &FfmpegHost, ff: u32, name: &str);
    #[wasm_bindgen(method, js_name = write)]
    fn js_write(this: &FfmpegHost, ff: u32, name: &str, blob: &JsValue);
    #[wasm_bindgen(method, js_name = exec)]
    fn js_exec(this: &FfmpegHost, ff: u32, args: Array, file: Option<&str>, matching: Option<&str>);
    #[wasm_bindgen(method, js_name = list)]
    fn js_list(this: &FfmpegHost, ff: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = read)]
    fn js_read(this: &FfmpegHost, ff: u32, name: &str, mime: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = zip)]
    fn js_zip(this: &FfmpegHost, names: Array, blobs: Array) -> JsValue;
    #[wasm_bindgen(method, js_name = answer)]
    fn js_answer(this: &FfmpegHost, ff: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = progress)]
    fn js_progress(this: &FfmpegHost) -> JsValue;
    #[wasm_bindgen(method, js_name = open)]
    fn js_open(this: &FfmpegHost, source: &JsValue, whole: bool) -> f64;
    #[wasm_bindgen(method, js_name = opened)]
    fn js_opened(this: &FfmpegHost, ticket: f64) -> JsValue;
}

fn strings<'a>(list: impl Iterator<Item = &'a String>) -> Array {
    list.map(|s| JsValue::from_str(s)).collect()
}

fn bytes(v: &JsValue) -> Vec<u8> {
    v.dyn_ref::<Uint8Array>().map(Uint8Array::to_vec).unwrap_or_default()
}

impl FfmpegHost {
    pub fn write(&self, ff: u32, name: &str, data: &Media) {
        let blob = match data {
            Media::Page { blob, .. } => to_js(blob),
            Media::Bytes(b) => to_js(&Value::blob("", b.clone())),
        };
        self.js_write(ff, name, &blob);
    }

    pub fn exec(&self, ff: u32, args: &[String], made: &Made) {
        let (file, matching) = match made {
            Made::Nothing => (None, None),
            Made::File(name) => (Some(name.as_str()), None),
            Made::Matching(pattern) => (None, Some(pattern.as_str())),
        };
        self.js_exec(ff, strings(args.iter()), file, matching);
    }

    pub fn list(&self, ff: u32) -> Vec<(String, bool)> {
        items(&self.js_list(ff)).filter_map(|n| Some((n.as_string()?, false))).collect()
    }

    pub fn read(&self, ff: u32, name: &str, mime: &str) -> Result<Value, String> {
        let blob = self.js_read(ff, name, mime);
        if blob.is_undefined() { Err(format!("{name} wasn't made")) } else { Ok(to_value(&blob)) }
    }

    pub fn zip(&self, files: &[(String, Value)]) -> Value {
        let blobs = files.iter().map(|(_, b)| to_js(b)).collect();
        to_value(&self.js_zip(strings(files.iter().map(|(n, _)| n)), blobs))
    }

    pub fn answer(&self, ff: u32) -> Option<FfmpegAnswer> {
        let answer = self.js_answer(ff);
        if !answer.is_object() {
            return None;
        }
        if let Some(e) = get(&answer, "failed").as_string() {
            return Some(Err(e));
        }
        let log = || items(&get(&answer, "log")).filter_map(|l| l.as_string()).collect();
        Some(Ok(get(&answer, "code").as_f64().map(|code| (code, log()))))
    }

    pub fn progress(&self) -> Vec<f64> {
        numbers(&self.js_progress())
    }

    pub fn open(&self, source: &Value, whole: bool) -> Ticket {
        self.js_open(&to_js(source), whole) as Ticket
    }

    pub fn opened(&self, ticket: Ticket) -> Option<Result<Media, String>> {
        let opened = self.js_opened(ticket as f64);
        if !opened.is_object() {
            return None;
        }
        if let Some(e) = get(&opened, "failed").as_string() {
            return Some(Err(e));
        }
        let blob = get(&opened, "blob");
        Some(Ok(if blob.is_undefined() {
            Media::Bytes(bytes(&get(&opened, "bytes")))
        } else {
            Media::Page { size: num(&blob, "size") as usize, head: bytes(&get(&opened, "head")), blob: to_value(&blob) }
        }))
    }
}
