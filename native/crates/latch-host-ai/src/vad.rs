//! Silero VAD v5 as @hackbuild/listen runs it (`sileroVad` in vad.js) through the app's pool
//! (services/ai/sileroVad.ts): each stream its own state and the last 64 samples of context, one
//! speech probability per 512-sample frame at 16 kHz.

use crate::onnx::{Graph, Tensorish};
use std::collections::HashMap;

/// `VAD_RECORDS[0].source` in @hackbuild/listen: pinned by commit, checked by its hash.
pub const URL: &str = "https://raw.githubusercontent.com/snakers4/silero-vad/63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01/src/silero_vad/data/silero_vad.onnx";
pub const SHA256: &str = "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31";
/// `VAD_FRAME`.
const FRAME: usize = 512;
const CONTEXT: usize = 64;

struct Stream {
    state: Vec<f32>,
    context: Vec<f32>,
}

impl Stream {
    fn new() -> Stream {
        Stream { state: vec![0.0; 2 * 128], context: vec![0.0; CONTEXT] }
    }
}

pub struct Vad {
    model: Graph,
    streams: HashMap<String, Stream>,
}

impl Vad {
    pub fn new(model: Graph) -> Vad {
        Vad { model, streams: HashMap::new() }
    }

    /// `pool.probs(key, frames)`: each whole frame's probability, in order (a part frame at the
    /// end is left out, and not kept).
    pub fn probs(&mut self, key: &str, frames: &[f32]) -> Result<Vec<f64>, String> {
        let stream = self.streams.entry(key.to_owned()).or_insert_with(Stream::new);
        let sr = Tensorish::i64(&[], vec![16000]);
        let mut out = Vec::new();
        for frame in frames.chunks_exact(FRAME) {
            let mut x = Vec::with_capacity(CONTEXT + FRAME);
            x.extend_from_slice(&stream.context);
            x.extend_from_slice(frame);
            stream.context = x[x.len() - CONTEXT..].to_vec();
            let input = Tensorish::f32(&[1, x.len()], x);
            let state = Tensorish::f32(&[2, 1, 128], stream.state.clone());
            let outputs = self.model.run(&[("input", &input), ("state", &state), ("sr", &sr)])?;
            let named = |name: &str| outputs.iter().find(|(n, _)| n == name).map(|(_, t)| t);
            // `out.stateN ?? out.state`, and `(out.output ?? Object.values(out)[0]).data[0]`.
            if let Some(next) = named("stateN").or_else(|| named("state")) {
                stream.state = next.floats_ref("stateN")?.1.to_vec();
            }
            let prob = named("output").or_else(|| outputs.first().map(|(_, t)| t)).ok_or("Silero gave no output")?;
            out.push(f64::from(*prob.floats_ref("output")?.1.first().ok_or("Silero's output is empty")?));
        }
        Ok(out)
    }

    /// `pool.release(key)`: the stream's state dropped.
    pub fn release(&mut self, key: &str) {
        self.streams.remove(key);
    }
}
