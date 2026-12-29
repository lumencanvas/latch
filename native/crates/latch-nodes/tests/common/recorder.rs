//! The recorder as tests/helpers/fakeRecorder.ts is: takes numbered from 1, each logged with what
//! was drawn on its canvas when it began and over it, its file `fake take <k>` once stopped; a
//! canvas's PNG (`toBlob`) a named read. Both come as a frame begins (`recLanded`), in the order
//! asked, or at once for a button's action.

use latch_value::{Blob, Value};
use serde_json::Value as J;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

/// `CHROME_TYPES`: what Chrome 150's MediaRecorder takes, of the types the app asks about.
const CHROME_TYPES: &[&str] = &[
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4",
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
];
/// @hackbuild/media's `RECORDER_TYPES`, and recorder.ts's `AUDIO_TYPES`, in the order asked.
const VIDEO_TYPES: &[&str] = &[
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4",
];
const AUDIO_TYPES: &[&str] = &["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

pub type Answer = Option<Arc<Blob>>;

#[derive(Default)]
pub struct ReplayRecorder {
    /// The story's types (`recTypes`); `None`, Chrome's.
    types: Option<Vec<String>>,
    /// `recFail`: the next recorder made throws this.
    fail: Option<String>,
    takes: u64,
    /// Each take's canvas and the type it was given.
    take: HashMap<u64, (Option<latch_core::canvas::CanvasId>, String)>,
    tickets: u64,
    /// Asked, in order, not landed yet.
    queued: VecDeque<(u64, Answer)>,
    landed: HashMap<u64, Answer>,
    /// `Date.now()` readings of what landed set going.
    pub dates: VecDeque<f64>,
}

impl ReplayRecorder {
    /// A script event of the recorder's; false for any other.
    pub fn script(&mut self, e: &J) -> bool {
        if let Some(t) = e.get("recTypes") {
            let list = t.as_array().expect("recTypes: a list");
            self.types = Some(list.iter().map(|v| v.as_str().expect("a type").to_owned()).collect());
        } else if let Some(m) = e.get("recFail") {
            self.fail = m.as_str().map(str::to_owned);
        } else {
            return false;
        }
        true
    }

    /// A frame begins: everything asked lands. How many.
    pub fn land(&mut self) -> usize {
        let n = self.queued.len();
        self.landed.extend(self.queued.drain(..));
        n
    }

    fn supported(&self, t: &str) -> bool {
        match &self.types {
            Some(list) => list.iter().any(|x| x == t),
            None => CHROME_TYPES.contains(&t),
        }
    }

    /// `pickMime`, then `new MediaRecorder(…)` (one that didn't fail): the take and its type.
    /// `ops` is what was drawn on the canvas since it was last taken.
    pub fn start(
        &mut self,
        calls: &mut Vec<Value>,
        canvas: Option<(latch_core::canvas::CanvasId, f64, f64, f64)>,
        ops: Option<Value>,
        audio: &[String],
        bits: Option<f64>,
    ) -> (u64, String) {
        let list = if canvas.is_some() { VIDEO_TYPES } else { AUDIO_TYPES };
        let mime = list.iter().find(|t| self.supported(t)).map_or(String::new(), |t| (*t).to_owned());
        self.takes += 1;
        let k = self.takes;
        let null_if_empty = |s: &str| if s.is_empty() { Value::Null } else { s.into() };
        let video = match (canvas, ops) {
            (Some((_, fps, w, h)), Some(ops)) => {
                obj(vec![("fps", Value::Num(fps)), ("w", Value::Num(w)), ("h", Value::Num(h)), ("ops", ops)])
            }
            _ => Value::Null,
        };
        let details = obj(vec![
            ("mime", null_if_empty(&mime)),
            ("bps", bits.map_or(Value::Null, Value::Num)),
            ("video", video),
            ("audio", Value::array(audio.iter().map(|a| a.as_str().into()).collect())),
        ]);
        calls.push(Value::array(vec!["recStart".into(), Value::Num(k as f64), details]));
        self.take.insert(k, (canvas.map(|c| c.0), mime.clone()));
        (k, mime)
    }

    /// `recFail`: the recorder being made throws this, before it takes anything.
    pub fn take_fail(&mut self) -> Option<String> {
        self.fail.take()
    }

    /// The canvas a take records.
    pub fn canvas_of(&self, take: u64) -> Option<latch_core::canvas::CanvasId> {
        self.take.get(&take).and_then(|t| t.0)
    }

    /// `recorder.stop()`: logged with what was drawn over the take; its file comes as the next
    /// frame begins, or at once (`now`).
    pub fn stop(&mut self, calls: &mut Vec<Value>, take: u64, ops: Option<Value>, now: bool) -> u64 {
        calls.push(Value::array(vec![
            "recStop".into(),
            Value::Num(take as f64),
            ops.unwrap_or(Value::Null),
            Value::Bool(now),
        ]));
        let mime = self.take.get(&take).map_or(String::new(), |t| t.1.clone());
        let mime = if mime.is_empty() { "video/webm".to_owned() } else { mime };
        let file = Arc::new(Blob { mime, bytes: format!("fake take {take}").into_bytes() });
        self.ask(Some(file), now)
    }

    /// A PNG of a canvas (read already, as its `n`-th read; `None` for a side of 0).
    pub fn png(&mut self, read: Option<u32>) -> u64 {
        let file =
            read.map(|n| Arc::new(Blob { mime: "image/png".into(), bytes: format!("canvas-read-{n}").into_bytes() }));
        self.ask(file, false)
    }

    fn ask(&mut self, answer: Answer, now: bool) -> u64 {
        self.tickets += 1;
        let t = self.tickets;
        if now {
            self.landed.insert(t, answer);
        } else {
            self.queued.push_back((t, answer));
        }
        t
    }

    pub fn answer(&mut self, ticket: u64) -> Option<Answer> {
        self.landed.remove(&ticket)
    }
}

fn obj(fields: Vec<(&str, Value)>) -> Value {
    Value::object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}
