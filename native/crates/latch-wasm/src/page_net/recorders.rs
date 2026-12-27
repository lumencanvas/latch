//! Record Video's and Record Audio's takes (`host/recorders.ts`).

use super::js::{get, message, num, object, text};
use crate::bridge::{map_to_js, to_js, to_value};
use latch_core::net::{TakeFrame, TakeNow};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type RecordersHost;

    #[wasm_bindgen(method, catch, js_name = audio)]
    fn js_audio(this: &RecordersHost, node: &str, frame: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = video)]
    fn js_video(
        this: &RecordersHost,
        node: &str,
        frame: &JsValue,
        canvas: &JsValue,
        now: &JsValue,
    ) -> Result<JsValue, JsValue>;
}

impl RecordersHost {
    /// A frame of `node`'s take; `canvas`: the element of [`latch_core::net::TakePicture::canvas`].
    pub fn frame(&self, node: &str, f: &TakeFrame<'_>, canvas: &JsValue) -> Result<TakeNow, String> {
        let frame = object([
            ("record", f.record.into()),
            ("stop", f.stop.into()),
            ("audio", to_js(f.audio)),
            ("controls", map_to_js(f.controls).into()),
        ]);
        let take = match &f.video {
            None => self.js_audio(node, &frame),
            Some(v) => {
                let now = object([
                    ("fps", v.fps.into()),
                    ("format", v.format.as_str().into()),
                    ("sound", v.sound.into()),
                    ("quality", v.quality.into()),
                    ("filename", v.file_name.as_str().into()),
                    ("autoDownload", v.auto_download.into()),
                ]);
                self.js_video(node, &frame, canvas, &now)
            }
        }
        .map_err(|e| message(&e))?;
        Ok(TakeNow {
            recording: get(&take, "recording").is_truthy(),
            seconds: num(&take, "seconds"),
            file: text(&take, "file"),
            take: to_value(&get(&take, "take")),
            done: get(&take, "done").is_truthy(),
            status: text(&take, "status"),
        })
    }
}
