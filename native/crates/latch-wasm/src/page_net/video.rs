//! Cameras and video files (`host/video.ts`). Each is the page's `<video>`, by its handle's number.

use super::js::{get, items, num, on};
use crate::bridge::{self, to_js};
use js_sys::{Object, Reflect};
use latch_core::net::{Camera, CameraAsk, Ticket, VideoFile, VideoProps};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type VideoHost;

    #[wasm_bindgen(method, js_name = cameraOpen)]
    fn js_camera_open(this: &VideoHost, width: &JsValue, height: &JsValue, device: &JsValue, exact: bool) -> f64;
    #[wasm_bindgen(method, js_name = cameraTake)]
    fn js_camera_take(this: &VideoHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = cameraDrop)]
    fn js_camera_drop(this: &VideoHost, ticket: f64);
    #[wasm_bindgen(method, js_name = close)]
    fn js_close(this: &VideoHost, video: &JsValue);

    #[wasm_bindgen(method, js_name = canvasPlayed)]
    fn js_canvas_played(this: &VideoHost, canvas: &JsValue, fps: f64) -> JsValue;

    #[wasm_bindgen(method, js_name = fileOpen)]
    fn js_file_open(this: &VideoHost, url: &str, props: &Object) -> JsValue;
    #[wasm_bindgen(method, js_name = fileClose)]
    fn js_file_close(this: &VideoHost, video: &JsValue);
    #[wasm_bindgen(method, js_name = filePlay)]
    fn js_file_play(this: &VideoHost, video: &JsValue);
    #[wasm_bindgen(method, js_name = filePause)]
    fn js_file_pause(this: &VideoHost, video: &JsValue);
    #[wasm_bindgen(method, js_name = fileSet)]
    fn js_file_set(this: &VideoHost, video: &JsValue, what: &str, value: &JsValue);
}

/// The `<video>` numbered `n`; `None` once the page has let it go.
fn element(n: u32) -> Option<JsValue> {
    let v = to_js(&Value::Opaque(format!("handle:video#{n}")));
    v.is_object().then_some(v)
}

/// A `<video>` value's element: anything else has none.
fn video_of(v: &Value) -> Option<JsValue> {
    let Value::Opaque(h) = v else { return None };
    h.strip_prefix("handle:video#")?.parse().ok().and_then(element)
}

pub fn time(v: &Value) -> Option<f64> {
    get(&video_of(v)?, "currentTime").as_f64()
}

pub fn size(v: &Value) -> Option<(f64, f64)> {
    let v = video_of(v)?;
    Some((num(&v, "videoWidth"), num(&v, "videoHeight")))
}

impl VideoHost {
    pub fn canvas_played(&self, canvas: &JsValue, fps: f64) -> Option<u32> {
        let video = self.js_canvas_played(canvas, fps);
        video.is_object().then(|| bridge::number(&video, "video"))
    }

    pub fn camera_open(&self, ask: &CameraAsk) -> Ticket {
        self.js_camera_open(&to_js(&ask.width), &to_js(&ask.height), &to_js(&ask.device), ask.exact) as Ticket
    }

    pub fn camera_opened(&self, ticket: Ticket) -> Option<Result<Camera, (String, String)>> {
        let answer = self.js_camera_take(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        let mut error = items(&get(&answer, "error")).map(|e| e.as_string().unwrap_or_default());
        if let (Some(name), Some(message)) = (error.next(), error.next()) {
            return Some(Err((name, message)));
        }
        let video = get(&answer, "video");
        Some(Ok(Camera {
            n: bridge::number(&video, "video"),
            width: num(&video, "videoWidth") as u32,
            height: num(&video, "videoHeight") as u32,
        }))
    }

    pub fn camera_forget(&self, ticket: Ticket) {
        self.js_camera_drop(ticket as f64);
    }

    pub fn close(&self, camera: u32) {
        if let Some(v) = element(camera) {
            self.js_close(&v);
        }
    }

    pub fn file_open(&self, url: &str, props: &VideoProps) -> u32 {
        let given = Object::new();
        let set = |k: &str, v: JsValue| {
            let _ = Reflect::set(&given, &k.into(), &v);
        };
        set("muted", props.muted.into());
        set("loop", props.looping.into());
        set("playbackRate", props.rate.into());
        set("volume", props.volume.into());
        bridge::number(&self.js_file_open(url, &given), "video")
    }

    pub fn file_close(&self, video: u32) {
        if let Some(v) = element(video) {
            self.js_file_close(&v);
        }
    }

    pub fn file_state(&self, video: u32) -> VideoFile {
        let Some(v) = element(video) else { return VideoFile::LOADING };
        VideoFile {
            paused: on(&v, "paused"),
            time: num(&v, "currentTime"),
            duration: get(&v, "duration").as_f64().unwrap_or(f64::NAN),
            ready: num(&v, "readyState") as u8,
            width: num(&v, "videoWidth") as u32,
            height: num(&v, "videoHeight") as u32,
        }
    }

    pub fn file_play(&self, video: u32) {
        if let Some(v) = element(video) {
            self.js_file_play(&v);
        }
    }

    pub fn file_pause(&self, video: u32) {
        if let Some(v) = element(video) {
            self.js_file_pause(&v);
        }
    }

    pub fn file_set(&self, video: u32, what: &str, value: &Value) {
        if let Some(v) = element(video) {
            self.js_file_set(&v, what, &to_js(value));
        }
    }
}
