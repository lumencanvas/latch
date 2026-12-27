//! What `latch play` says on stdout, one JSON line an event, for whatever started it (the desktop
//! app, a supervisor):
//!
//! ```text
//! {"event":"playing","flow":"Night","nodes":12}
//! {"event":"error","node":"abc","type":"http-request","message":"…"}     message null: it's over
//! {"event":"beat","frame":600,"fps":59.9}                                 once a second
//! ```
//!
//! Nobody reading any more (the app that started it is gone) ends the show.

use latch_core::engine::Engine;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Write;

const BEAT_MS: f64 = 1000.0;

#[derive(Default)]
pub struct Events {
    /// Each node's error, as last said.
    errors: HashMap<String, String>,
    /// The last beat: its time and its frame.
    beat: (f64, u64),
}

/// One event; false when nobody reads them.
fn say(out: &mut impl Write, event: &Value) -> bool {
    writeln!(out, "{event}").and_then(|()| out.flush()).is_ok()
}

impl Events {
    pub fn playing(&self, flow: &str, nodes: usize, out: &mut impl Write) -> bool {
        say(out, &json!({ "event": "playing", "flow": flow, "nodes": nodes }))
    }

    /// Frame `k` ran, `now_ms` in: the errors that changed, and the beat when it's due.
    pub fn frame(&mut self, engine: &Engine, ids: &[String], k: u64, now_ms: f64, out: &mut impl Write) -> bool {
        for id in ids {
            let (now, said) = (engine.last_error(id), self.errors.get(id));
            if now == said.map(String::as_str) {
                continue;
            }
            let now = now.map(str::to_owned);
            let ty = engine.nodes().find(|(n, _)| n == id).map(|(_, ty)| ty);
            if !say(out, &json!({ "event": "error", "node": id, "type": ty, "message": now })) {
                return false;
            }
            match now {
                Some(e) => self.errors.insert(id.clone(), e),
                None => self.errors.remove(id),
            };
        }
        let (at, frame) = self.beat;
        if now_ms - at < BEAT_MS {
            return true;
        }
        self.beat = (now_ms, k);
        let fps = (k - frame) as f64 * 1000.0 / (now_ms - at);
        say(out, &json!({ "event": "beat", "frame": k, "fps": (fps * 10.0).round() / 10.0 }))
    }
}
