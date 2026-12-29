//! `@hackbuild/listen` 0.1.8's voice activity (its `dist/vad.js`, the maintainer's package): a
//! per-frame speech probability, from Silero (the AI service's) or an energy gate with no weights,
//! feeds a state machine that finds utterances. While the character talks, the machine swaps to
//! stricter thresholds so its own voice from the speakers doesn't count; speech that clears the
//! stricter bar is a barge-in. Only what Speech Recognition's Voice mode uses: the machine with
//! its default frame (512 samples at 16 kHz), pre-pad and longest utterance, and the energy source.

use latch_value::math::log10;
use latch_value::number::{js_max, js_min};
use std::collections::VecDeque;

/// Samples a frame, at 16 kHz.
pub const FRAME: usize = 512;

/// A machine's thresholds: speech from `positive`, quiet under `negative`, confirmed after
/// `min_speech_ms` of speech.
#[derive(Clone, Copy, Debug)]
pub struct Thresholds {
    positive: f64,
    negative: f64,
    min_speech_ms: f64,
}

/// `IDLE`: while the character is quiet.
pub const IDLE: Thresholds = Thresholds { positive: 0.5, negative: 0.35, min_speech_ms: 250.0 };
/// `TALKING`: stricter, while the character talks.
pub const TALKING: Thresholds = Thresholds { positive: 0.85, negative: 0.6, min_speech_ms: 450.0 };

/// `VadEvent`, as far as the node reads one.
#[derive(Debug, PartialEq)]
pub enum VadEvent {
    Start,
    /// Speech held long enough to count; whether the character was talking.
    Confirmed(bool),
    /// An utterance ended: its audio, pre-pad included.
    End(Vec<f32>),
    /// One that ended too short to count.
    Misfire,
}

/// `VadMachine`.
#[derive(Debug)]
pub struct VadMachine {
    /// `redemptionMs`: the quiet that ends an utterance, as the comparison takes it (a number).
    redemption_ms: f64,
    talking: bool,
    active: bool,
    confirmed: bool,
    frames: Vec<Vec<f32>>,
    pre: VecDeque<Vec<f32>>,
    speech_frames: u32,
    quiet_frames: u32,
}

/// `preSpeechPadMs`, `maxSec`: the defaults.
const PRE_SPEECH_PAD_MS: f64 = 300.0;
const MAX_SEC: f64 = 24.0;

impl VadMachine {
    /// `new VadMachine({ redemptionMs })`.
    pub fn new(redemption_ms: f64) -> Self {
        VadMachine {
            redemption_ms,
            talking: false,
            active: false,
            confirmed: false,
            frames: Vec::new(),
            pre: VecDeque::new(),
            speech_frames: 0,
            quiet_frames: 0,
        }
    }

    /// `ms`: a frame's length.
    fn ms() -> f64 {
        (FRAME as f64 / 16000.0) * 1000.0
    }

    fn thresholds(&self) -> Thresholds {
        if self.talking { TALKING } else { IDLE }
    }

    /// `setTalking(b)`.
    pub fn set_talking(&mut self, b: bool) {
        self.talking = b;
    }

    fn reset(&mut self) {
        self.active = false;
        self.confirmed = false;
        self.frames.clear();
        self.pre.clear();
        self.speech_frames = 0;
        self.quiet_frames = 0;
    }

    /// `process(prob, frame)`: one frame and its speech probability; the events it caused.
    pub fn process(&mut self, prob: f64, frame: Vec<f32>) -> Vec<VadEvent> {
        let th = self.thresholds();
        let mut out = Vec::new();
        let speech = prob >= th.positive;
        if !self.active {
            if !speech {
                self.pre.push_back(frame);
                let keep = (PRE_SPEECH_PAD_MS / VadMachine::ms()).ceil() as usize;
                if self.pre.len() > keep {
                    self.pre.pop_front();
                }
                return out;
            }
            self.active = true;
            self.frames = self.pre.drain(..).collect();
            self.speech_frames = 0;
            self.quiet_frames = 0;
            self.confirmed = false;
            out.push(VadEvent::Start);
        }
        self.frames.push(frame);
        if speech {
            self.speech_frames += 1;
            self.quiet_frames = 0;
        } else if prob < th.negative {
            self.quiet_frames += 1;
        }
        if !self.confirmed && f64::from(self.speech_frames) * VadMachine::ms() >= th.min_speech_ms {
            self.confirmed = true;
            out.push(VadEvent::Confirmed(self.talking));
        }
        let long = (self.frames.len() * FRAME) as f64 >= MAX_SEC * 16000.0;
        if f64::from(self.quiet_frames) * VadMachine::ms() >= self.redemption_ms || long {
            out.push(self.finish());
        }
        out
    }

    /// `finish()`: the utterance ends now, an `End` with its audio if it counted.
    fn finish(&mut self) -> VadEvent {
        let th = self.thresholds();
        let ok = self.confirmed || f64::from(self.speech_frames) * VadMachine::ms() >= th.min_speech_ms;
        let frames = std::mem::take(&mut self.frames);
        self.reset();
        if !ok {
            return VadEvent::Misfire;
        }
        VadEvent::End(frames.concat())
    }
}

/// `energyVad()`: a probability rising from 0 at 3 dB over a tracked noise floor to 1 at 15 dB
/// over it; the floor follows quiet frames quickly and loud ones slowly.
#[derive(Debug)]
pub struct Energy {
    floor: f64,
}

impl Default for Energy {
    fn default() -> Self {
        Energy { floor: -60.0 }
    }
}

impl Energy {
    /// `prob(frame)`.
    pub fn prob(&mut self, frame: &[f32]) -> f64 {
        let s = frame.iter().fold(0.0, |s, &v| s + f64::from(v) * f64::from(v));
        let db = 10.0 * log10(s / js_max(1.0, frame.len() as f64) + 1e-12);
        self.floor += (db - self.floor) * if db < self.floor { 0.2 } else { 0.002 };
        js_min(1.0, js_max(0.0, (db - self.floor - 3.0) / 12.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(v: f32) -> Vec<f32> {
        vec![v; FRAME]
    }

    #[test]
    fn an_utterance_is_confirmed_then_ends_after_the_pause() {
        let mut m = VadMachine::new(96.0);
        // Pre-pad: at most 10 quiet frames kept.
        for _ in 0..12 {
            assert!(m.process(0.0, frame(0.0)).is_empty());
        }
        assert_eq!(m.process(0.9, frame(1.0)), vec![VadEvent::Start]);
        for _ in 0..6 {
            assert!(m.process(0.9, frame(1.0)).is_empty());
        }
        // 8 frames of speech = 256 ms ≥ 250.
        assert_eq!(m.process(0.9, frame(1.0)), vec![VadEvent::Confirmed(false)]);
        assert!(m.process(0.4, frame(0.0)).is_empty(), "between the thresholds isn't quiet");
        m.process(0.1, frame(0.0));
        m.process(0.1, frame(0.0));
        let ev = m.process(0.1, frame(0.0));
        let [VadEvent::End(audio)] = ev.as_slice() else { panic!("{ev:?}") };
        assert_eq!(audio.len(), (10 + 8 + 4) * FRAME);
    }

    #[test]
    fn a_short_sound_is_a_misfire_and_talking_is_stricter() {
        let mut m = VadMachine::new(64.0);
        m.process(0.9, frame(1.0));
        m.process(0.0, frame(0.0));
        assert_eq!(m.process(0.0, frame(0.0)), vec![VadEvent::Misfire]);
        m.set_talking(true);
        assert!(m.process(0.8, frame(1.0)).is_empty(), "0.8 isn't speech while talking");
    }

    #[test]
    fn the_energy_floor_follows_the_room() {
        let mut e = Energy::default();
        assert_eq!(e.prob(&frame(0.0)), 0.0);
        assert!(e.prob(&frame(0.5)) > 0.9);
    }
}
