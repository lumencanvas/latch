//! `AudioBufferServiceImpl` (services/audio/AudioBufferService.ts): what an AI node hears of an
//! audio node, kept as the last few seconds of 2048-frame chunks and read back resampled to the
//! rate a model wants. The capture itself is the host's ([`Net::capture_new`]).
//!
//! Each chunk is handled as `onaudioprocess` handles it, when the node next pumps the capture
//! ([`AudioBufferService::pump`], every frame it runs): kept, tapped, and its level run through the
//! voice detection at the frame's `Date.now()`, which a page's handler reads as the chunk comes.
//! The recorders hand a frame's chunks over as its clock moves on, before the node runs, so the
//! two agree; a live capture's chunks are timed to the frame they're taken in.

use latch_core::net::{Net, Ticket};
use latch_value::Value;
use latch_value::number::js_min;
use std::collections::VecDeque;

/// The script processor's buffer, frames.
const CHUNK: f64 = 2048.0;

/// `VADState`.
#[derive(Default, Clone, Copy)]
pub struct VadState {
    pub speaking: bool,
    pub speech_start: Option<f64>,
    silence_start: Option<f64>,
}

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
    /// `vadThreshold` and `vadSilenceDuration`, as numbers (each comparison takes them so).
    vad_threshold: f64,
    vad_silence: f64,
    vad: VadState,
    /// `noiseFloor`: the room's level while nobody speaks.
    noise_floor: Option<f64>,
    /// The time chunks taken now are handled at (the frame's `Date.now()`).
    now: f64,
    /// `tap`: every chunk since the last [`AudioBufferService::take_tap`], and how many samples.
    tap: Option<Vec<Vec<f32>>>,
    tap_length: usize,
    /// Source samples not yet resampled, and where the next output sample falls among them.
    tap_carry: Vec<f32>,
    tap_phase: f64,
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
        // `options.vadThreshold ?? 0.01`, `options.vadSilenceDuration ?? 500`: the Audio Classifier
        // gives none; Speech Recognition sets its own each frame.
        self.vad_threshold = 0.01;
        self.vad_silence = 500.0;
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
        self.noise_floor = None;
        self.vad = VadState::default();
        self.stop_tap();
    }

    /// The chunks the processor was handed since, handled at `now` (see the module's note).
    pub fn pump(&mut self, net: &mut dyn Net, now: f64) {
        self.now = now;
        self.take_chunks(net);
    }

    /// The chunks the processor was handed since, each as `onaudioprocess` handles it: kept (the
    /// oldest dropped past `maxBufferChunks`), tapped, and its level heard.
    fn take_chunks(&mut self, net: &mut dyn Net) {
        let Some(c) = self.capture else { return };
        for chunk in net.capture_chunks(c) {
            self.update_vad(&chunk);
            if let Some(tap) = &mut self.tap {
                self.tap_length += chunk.len();
                tap.push(chunk.clone());
                // Nobody read it for a while: only the last few seconds kept.
                while self.tap_length as f64 > self.source_rate * 10.0 && tap.len() > 1 {
                    self.tap_length -= tap.remove(0).len();
                }
            }
            self.ring.push_back(chunk);
            while self.ring.len() as f64 > self.max_chunks {
                self.ring.pop_front();
            }
        }
    }

    /// `updateVAD(samples)`: the chunk's RMS against the threshold, or clearly above the room's
    /// floor (learnt while quiet: fast down, slow up; creeping up under a steady sound held 4 s).
    fn update_vad(&mut self, samples: &[f32]) {
        let sum = samples.iter().fold(0.0, |s, &v| s + f64::from(v) * f64::from(v));
        let rms = (sum / samples.len() as f64).sqrt();
        let now = self.now;
        match self.noise_floor {
            None => self.noise_floor = Some(rms),
            Some(floor) if !self.vad.speaking || rms < floor => {
                let k = if rms < floor { 0.2 } else { 0.01 };
                self.noise_floor = Some(floor + (rms - floor) * k);
            }
            Some(floor) => {
                if self.vad.speech_start.is_some_and(|t| now - t > 4000.0) {
                    self.noise_floor = Some(floor + (rms - floor) * 0.002);
                }
            }
        }
        if rms > self.effective_threshold() {
            if !self.vad.speaking {
                self.vad.speaking = true;
                self.vad.speech_start = Some(now);
            }
            self.vad.silence_start = None;
        } else if self.vad.speaking {
            match self.vad.silence_start {
                None => self.vad.silence_start = Some(now),
                Some(t) if now - t > self.vad_silence => self.vad = VadState::default(),
                Some(_) => {}
            }
        }
    }

    /// `effectiveVadThreshold()`.
    fn effective_threshold(&self) -> f64 {
        latch_value::number::js_max(self.vad_threshold, self.noise_floor.unwrap_or(0.0) * 2.5)
    }

    /// `setVadThreshold(threshold)`, `setVadSilenceDuration(ms)`, each as a number.
    pub fn set_vad(&mut self, threshold: f64, silence: f64) {
        self.vad_threshold = threshold;
        self.vad_silence = silence;
    }

    /// `getVadState()`.
    pub fn vad_state(&self) -> VadState {
        self.vad
    }

    /// `restartUtterance()`: a new utterance timed from `now`, while speaking.
    pub fn restart_utterance(&mut self, now: f64) {
        if self.vad.speaking {
            self.vad.speech_start = Some(now);
        }
    }

    /// `getFullBuffer()`: everything kept, at the target rate.
    pub fn get_full_buffer(&mut self, net: &mut dyn Net) -> Vec<f32> {
        self.take_chunks(net);
        let combined: Vec<f32> = self.ring.iter().flatten().copied().collect();
        if combined.is_empty() {
            return Vec::new();
        }
        resample(&combined, self.source_rate, self.target_rate)
    }

    /// `clearBuffer()`.
    pub fn clear_buffer(&mut self) {
        self.ring.clear();
    }

    /// `startTap()`: every chunk from now kept for [`AudioBufferService::take_tap`].
    pub fn start_tap(&mut self) {
        self.tap.get_or_insert_with(Vec::new);
    }

    /// `stopTap()`.
    pub fn stop_tap(&mut self) {
        self.tap = None;
        self.tap_length = 0;
        self.tap_carry.clear();
        self.tap_phase = 0.0;
    }

    /// `takeTap()`: everything captured since the last call, at the target rate, the resampler's
    /// position carried across calls so no sample is dropped or repeated at the seams.
    pub fn take_tap(&mut self) -> Vec<f32> {
        let Some(tap) = &mut self.tap else { return Vec::new() };
        if tap.is_empty() && self.tap_carry.is_empty() {
            return Vec::new();
        }
        let mut src = std::mem::take(&mut self.tap_carry);
        for c in tap.drain(..) {
            src.extend(c);
        }
        self.tap_length = 0;
        let ratio = self.source_rate / self.target_rate;
        let last = src.len() as f64 - 1.0;
        let n = if last > self.tap_phase { ((last - self.tap_phase) / ratio).ceil() as usize } else { 0 };
        let out = (0..n)
            .map(|i| {
                let p = self.tap_phase + i as f64 * ratio;
                let k = p.floor();
                let f = p - k;
                let k = k as usize;
                (f64::from(src[k]) * (1.0 - f) + f64::from(src[k + 1]) * f) as f32
            })
            .collect();
        let next = self.tap_phase + n as f64 * ratio;
        let keep = (next.floor() as usize).min(src.len());
        self.tap_carry = src.split_off(keep);
        self.tap_phase = next - keep as f64;
        out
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
