//! `AudioBufferServiceImpl` (services/audio/AudioBufferService.ts): what an AI node hears of an
//! audio node, kept as the last few seconds of 2048-frame chunks and read back resampled to the
//! rate a model wants. The capture itself is the host's ([`Net::capture_new`]).
//!
//! Only what the Audio Classifier uses is here: Speech Recognition's voice detection and
//! recording tap come with it.

use latch_core::net::{Net, Ticket};
use latch_value::Value;
use latch_value::number::js_min;
use std::collections::VecDeque;

/// The script processor's buffer, frames.
const CHUNK: f64 = 2048.0;

#[derive(Default)]
pub struct AudioBufferService {
    /// `audioContext`: the capture, once made.
    capture: Option<Ticket>,
    /// `toneStreamDest` and `toneSourceNode`: the stream a Tone node was connected to.
    tone: Option<(String, String)>,
    ring: VecDeque<Vec<f32>>,
    max_chunks: f64,
    source_rate: f64,
    target_rate: f64,
    connected: bool,
}

impl AudioBufferService {
    /// `connected`.
    pub fn connected(&self) -> bool {
        self.connected
    }

    /// `connectSource(node, { bufferDuration, sampleRate })`: the node's own stream if it has one
    /// (the microphone's), else a stream on the graph it's connected to. What it throws, the
    /// promise rejects with.
    pub fn connect_source(&mut self, net: &mut dyn Net, node: &str, duration: f64, rate: f64) -> Result<(), String> {
        self.disconnect(net);
        self.target_rate = rate;
        let stream = if net.audio_has_stream(node) {
            node.to_owned()
        } else {
            let dest = net.audio_new("MediaStreamDestination", &Value::Null);
            self.tone = Some((node.to_owned(), dest.clone()));
            net.audio_connect(node, &dest, 0, 0);
            dest
        };
        let (capture, source_rate) = net.capture_new()?;
        self.capture = Some(capture);
        self.source_rate = source_rate;
        self.max_chunks = (duration * (source_rate / CHUNK)).ceil();
        self.ring.clear();
        net.capture_source(capture, &stream);
        self.connected = true;
        Ok(())
    }

    /// `disconnect()`: the Tone node let go of, the capture closed, what was kept dropped.
    pub fn disconnect(&mut self, net: &mut dyn Net) {
        if let Some((node, dest)) = self.tone.take() {
            net.audio_disconnect(&node, Some(&dest));
        }
        if let Some(c) = self.capture.take() {
            net.capture_close(c);
        }
        self.ring.clear();
        self.connected = false;
    }

    /// The chunks the processor was handed since, each kept as `onaudioprocess` keeps it: the
    /// oldest dropped past `maxBufferChunks`.
    fn take_chunks(&mut self, net: &mut dyn Net) {
        let Some(c) = self.capture else { return };
        for chunk in net.capture_chunks(c) {
            self.ring.push_back(chunk);
            while self.ring.len() as f64 > self.max_chunks {
                self.ring.pop_front();
            }
        }
    }

    /// `getBuffer(durationMs)`: the most recent `ms` (as much as is kept), at the target rate.
    pub fn get_buffer(&mut self, net: &mut dyn Net, ms: f64) -> Vec<f32> {
        self.take_chunks(net);
        if self.ring.is_empty() {
            return Vec::new();
        }
        let chunk = self.ring[0].len() as f64;
        let needed = js_min(ms * (self.source_rate / 1000.0), self.ring.len() as f64 * chunk);
        // `slice(-n)`: the last n, or all of them for 0.
        let n = (needed / chunk).ceil();
        let skip = if n > 0.0 && n < self.ring.len() as f64 { self.ring.len() - n as usize } else { 0 };
        let combined: Vec<f32> = self.ring.iter().skip(skip).flatten().copied().collect();
        let start = (combined.len() as f64 - needed.floor()).max(0.0) as usize;
        resample(&combined[start..], self.source_rate, self.target_rate)
    }
}

/// `resample(input, from, to)`: linear interpolation, each sample worked in doubles.
pub fn resample(input: &[f32], from: f64, to: f64) -> Vec<f32> {
    if from == to {
        return input.to_vec();
    }
    let ratio = from / to;
    let len = (input.len() as f64 / ratio).floor() as usize;
    (0..len)
        .map(|i| {
            let at = i as f64 * ratio;
            let floor = at.floor();
            let ceil = (floor as usize + 1).min(input.len() - 1);
            let fraction = at - floor;
            (f64::from(input[floor as usize]) * (1.0 - fraction) + f64::from(input[ceil]) * fraction) as f32
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampling_by_three_keeps_every_third_sample() {
        let input: Vec<f32> = (0..10).map(|i| i as f32 * 0.1).collect();
        assert_eq!(resample(&input, 48000.0, 16000.0), vec![0.0, 0.3, 0.6]);
        assert_eq!(resample(&input, 16000.0, 16000.0), input);
        // between samples, in doubles
        assert_eq!(resample(&[0.0, 1.0], 3.0, 2.0), vec![0.0]);
        assert_eq!(resample(&[0.0, 1.0, 1.0], 3.0, 2.0), vec![0.0, 1.0]);
        // the weights in doubles, the sum rounded once
        let (a, b) = (0.2f32, 0.7f32);
        let at = 4.0 / 3.0;
        let w = at - 1.0;
        assert_eq!(resample(&[0.1, a, b, 0.9], 4.0, 3.0)[1], (f64::from(a) * (1.0 - w) + f64::from(b) * w) as f32);
    }
}
