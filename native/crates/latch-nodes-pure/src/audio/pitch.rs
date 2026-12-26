//! Pitch Detect (registry/audio/pitch-detect/node.ts): McLeod's normalised square difference over
//! the latest 2048 samples of an analyser on the context (`createAnalyser`, read with
//! `getFloatTimeDomainData`). Its state is `pitchState`, kept with the audio nodes' shared state
//! ([`Audio`]): Stop and node removal let it go in their order.

use super::{Audio, audio_node};
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::math::log2;
use latch_value::number::{js_max, js_min, js_round, to_number};
use latch_value::{Value, strict_eq};

const NOTE_NAMES: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/// How long a detected pitch is held through frames with none (a breath, a dropout).
const HOLD_SECONDS: f64 = 0.15;
/// The analyser's `fftSize`: samples read each frame.
const SIZE: usize = 2048;

/// `autoCorrelate`: the period is the first peak near the strongest correlation, refined between
/// samples; the confidence is that peak's height. As TS keeps them, the centred samples and the
/// correlations are 32-bit (`Float32Array`), the energies and sums 64-bit. Frequency 0 is none.
fn auto_correlate(buffer: &[f32], sample_rate: f64, min_freq: f64, max_freq: f64) -> (f64, f64) {
    const NONE: (f64, f64) = (0.0, 0.0);
    let size = buffer.len();
    let mut sum = 0.0;
    for &v in buffer {
        sum += f64::from(v);
    }
    let dc = sum / size as f64;
    let mut x = vec![0f32; size];
    let mut energy = vec![0f64; size + 1];
    for i in 0..size {
        x[i] = (f64::from(buffer[i]) - dc) as f32;
        energy[i + 1] = energy[i] + f64::from(x[i]) * f64::from(x[i]);
    }
    if (energy[size] / size as f64).sqrt() < 0.01 {
        return NONE;
    }
    // Lags to search, one wider on each side so the ends can be told apart from peaks. Bounds
    // from controls that aren't numbers are NaN: no lag runs (`k <= NaN`), so nothing is found.
    let lo = js_max(1.0, (sample_rate / max_freq).floor() - 1.0);
    let hi = js_min(size as f64 - 2.0, (sample_rate / min_freq).ceil() + 1.0);
    if hi - lo < 2.0 || lo.is_nan() || hi.is_nan() {
        return NONE;
    }
    let (lo, hi) = (lo as usize, hi as usize);
    let mut corr = vec![0f32; size];
    let mut best = f64::NEG_INFINITY;
    for k in lo..=hi {
        let mut c = 0.0;
        for i in 0..size - k {
            c += f64::from(x[i]) * f64::from(x[i + k]);
        }
        let m = energy[size - k] + (energy[size] - energy[k]);
        corr[k] = if m > 0.0 { ((2.0 * c) / m) as f32 } else { 0.0 };
        if k > lo && k < hi && f64::from(corr[k]) > best {
            best = f64::from(corr[k]);
        }
    }
    if best.is_nan() || best <= 0.0 {
        return NONE;
    }
    // The first local peak that comes close to the strongest one is the period.
    for k in lo + 1..hi {
        let (a, b, c) = (f64::from(corr[k - 1]), f64::from(corr[k]), f64::from(corr[k + 1]));
        if b >= best * 0.9 && b >= a && b >= c {
            let bend = a - 2.0 * b + c;
            let lag = if bend < 0.0 { k as f64 + (a - c) / (2.0 * bend) } else { k as f64 };
            let frequency = sample_rate / lag;
            if frequency < min_freq || frequency > max_freq {
                return NONE;
            }
            return (frequency, js_max(0.0, js_min(1.0, b)));
        }
    }
    NONE
}

/// A detector's `pitchState`: made once audio arrives, kept while it's away.
pub struct PitchState {
    analyser: String,
    /// `prevInput`: what was wired last time (`null` at first), compared with `!==`.
    prev: Value,
    last_freq: f64,
    silent_for: f64,
}

impl PitchState {
    /// `releasePitchState`: the input let go of the analyser, the analyser of everything.
    pub fn release(&self, net: &mut dyn Net) {
        if let Some(p) = audio_node(&self.prev) {
            net.audio_disconnect(p, Some(&self.analyser));
        }
        net.audio_disconnect(&self.analyser, None);
    }
}

#[derive(Default)]
pub struct PitchDetect;

impl Node for PitchDetect {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        // Raw controls, `?? default`: what isn't a number is coerced where it's divided or compared.
        let min_freq = to_number(&ctx.control_or("minFreq", Value::Num(50.0)));
        let max_freq = to_number(&ctx.control_or("maxFreq", Value::Num(2000.0)));
        if !audio.truthy() {
            return Ok(silent());
        }
        let dt = ctx.delta_time;
        let id = ctx.node_id.to_owned();
        let (shared, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(silent()) };
        let state = shared.pitch.entry(id).or_insert_with(|| PitchState {
            analyser: net.audio_new("analyser", &Value::Null),
            prev: Value::Null,
            last_freq: 0.0,
            silent_for: 0.0,
        });
        if !strict_eq(&state.prev, &audio) {
            // `prevInput.disconnect(analyser)` and `audio.connect(analyser)`, each in a try: what
            // isn't an audio node throws there, and that's ignored.
            if let Some(p) = audio_node(&state.prev) {
                net.audio_disconnect(p, Some(&state.analyser));
            }
            if let Some(a) = audio_node(&audio) {
                net.audio_connect(a, &state.analyser, 0, 0);
            }
            state.prev = audio;
        }
        // `getFloatTimeDomainData` into a Float32Array.
        let buffer: Vec<f32> = net.audio_read(&state.analyser, SIZE).into_iter().map(|v| v as f32).collect();
        let (frequency, confidence) = auto_correlate(&buffer, net.audio_sample_rate(), min_freq, max_freq);
        if frequency > 0.0 {
            state.silent_for = 0.0;
        } else {
            // `ctx.deltaTime || 1 / 60`.
            state.silent_for += if dt == 0.0 || dt.is_nan() { 1.0 / 60.0 } else { dt };
        }
        let smoothed = if frequency > 0.0 {
            frequency
        } else if state.silent_for <= HOLD_SECONDS {
            state.last_freq
        } else {
            0.0
        };
        state.last_freq = smoothed;
        let (mut note, mut octave, mut midi) = ("", 0.0, 0.0);
        if smoothed > 0.0 {
            midi = js_round(12.0 * log2(smoothed / 440.0) + 69.0);
            // A pitch is at least sampleRate / 2046 Hz (MIDI 18 at 48 kHz): `midi % 12` is a name.
            note = NOTE_NAMES[(midi as i64).rem_euclid(12) as usize];
            octave = (midi / 12.0).floor() - 1.0;
        }
        Ok(outputs([
            ("frequency", Value::Num(js_round(smoothed * 10.0) / 10.0)),
            ("note", Value::Str(note.into())),
            ("octave", Value::Num(octave)),
            ("midi", Value::Num(midi)),
            ("confidence", Value::Num(js_round(confidence * 100.0) / 100.0)),
        ]))
    }
}

/// Nothing heard.
fn silent() -> Outputs {
    outputs([
        ("frequency", Value::Num(0.0)),
        ("note", Value::Str(String::new())),
        ("octave", Value::Num(0.0)),
        ("midi", Value::Num(0.0)),
        ("confidence", Value::Num(0.0)),
    ])
}

/// Its note goes through `Math.log2`.
pub const NODES: &[Ported] = &[Ported::new::<PitchDetect>("pitch-detect").parity(Parity::Ulps(4))];
