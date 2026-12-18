//! The analysis nodes, each an FFT on its input read every frame: `audio-analyzer`
//! (registry/audio/audio-analyzer/node.ts: with a meter, into Level, Bass, Mid, High and a
//! 32-band spectrum) and `beat-detect` (registry/audio/beat-detect/node.ts: beats in the bass).

use super::{Audio, audio_node};
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_pow, js_round, to_number};
use latch_value::{Map, Value, math};

/// The FFT's bins (`new Tone.FFT(256)`).
const FFT_SIZE: usize = 256;

/// Musical's band edges, Hz: Bass from 20, Mid from 250, High from 4 k to 16 k.
const MUSIC_EDGES: [f64; 4] = [20.0, 250.0, 4000.0, 16000.0];

/// The quietest level the follower tracks, dB (the meter reads −∞ in silence).
const FLOOR_DB: f64 = -100.0;

/// `spectrumBands`: FFT dB bins into `n` log-spaced bands, 0..1 (−90 dB → 0, −20 dB → 1).
pub fn spectrum_bands(fft: &[f64], n: usize) -> Vec<f64> {
    let bins = fft.len() as f64;
    let mut out = Vec::new();
    if bins < 2.0 {
        return out;
    }
    let n = n as f64;
    let mut b = 0.0;
    while b < n {
        let lo = js_max(1.0, js_pow(bins, b / n).floor());
        let hi = js_max(lo + 1.0, js_pow(bins, (b + 1.0) / n).floor());
        let (mut sum, mut k) = (0.0, 0.0);
        let mut i = lo;
        while i < js_min(hi, bins) {
            sum += fft[i as usize];
            k += 1.0;
            i += 1.0;
        }
        let db = if k > 0.0 { sum / k } else { -100.0 };
        out.push(js_max(0.0, js_min(1.0, (db + 90.0) / 70.0)));
        b += 1.0;
    }
    out
}

/// `bandBins`: the FFT bins of Bass, Mid and High, each [start, end). Musical by frequency (a
/// bin per band at least, the 0 Hz bin left out); Wide the bottom tenth, on to half, and the rest.
pub fn band_bins(bins: f64, bin_hz: f64, wide: bool) -> [(f64, f64); 3] {
    if wide {
        let tenth = (bins * 0.1).floor();
        let half = (bins * 0.5).floor();
        return [(0.0, tenth), (tenth, half), (half, bins)];
    }
    let from = |hz: f64| (hz / bin_hz).ceil();
    let e0 = js_max(1.0, from(MUSIC_EDGES[0]));
    let e1 = js_max(e0 + 1.0, from(MUSIC_EDGES[1]));
    let e2 = js_max(e1 + 1.0, from(MUSIC_EDGES[2]));
    let e3 = js_max(e2 + 1.0, from(MUSIC_EDGES[3]));
    let clip = |i: f64| js_min(i, bins);
    [(clip(e0), clip(e1)), (clip(e1), clip(e2)), (clip(e2), clip(e3))]
}

/// `followLevel`: one step of an attack/release envelope follower on a dB level (time constants
/// in seconds; 0 jumps straight there).
pub fn follow_level(prev: f64, target: f64, dt: f64, attack: f64, release: f64) -> f64 {
    let t = if target.is_finite() { js_max(FLOOR_DB, target) } else { FLOOR_DB };
    let tau = if t > prev { attack } else { release };
    if tau.is_nan() || tau <= 0.0 || !prev.is_finite() {
        return t;
    }
    prev + (t - prev) * (1.0 - math::exp(-js_max(0.0, dt) / tau))
}

/// `audio-analyzer`.
#[derive(Default)]
pub struct AudioAnalyzer {
    /// `envelopeState`: the follower's last level and when it was taken (ms).
    env: Option<(f64, f64)>,
}

impl Node for AudioAnalyzer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        // 1 would freeze the analyser at its first frame: capped.
        let raw = to_number(&ctx.control_or("smoothing", Value::Num(0.8)));
        let smoothing = if raw.is_finite() { js_min(0.99, js_max(0.0, raw)) } else { 0.8 };
        if !audio.truthy() {
            return Ok(outputs([
                ("level", Value::Num(f64::NEG_INFINITY)),
                ("bass", Value::Num(0.0)),
                ("mid", Value::Num(0.0)),
                ("high", Value::Num(0.0)),
                ("spectrum", Value::array(Vec::new())),
            ]));
        }
        let wide = matches!(ctx.control("bands"), Value::Str(s) if s == "wide");
        let attack = js_max(0.0, ctx.num("attack", 0.0));
        let release = js_max(0.0, ctx.num("release", 0.0));
        let id = ctx.node_id.to_owned();
        let source = audio_node(&audio).map(str::to_owned);
        let (state, net, _) = ctx.shared_net::<Audio>();
        let (fft, level, rate) = match net {
            Some(net) => read(state, net, &id, source.as_deref(), smoothing)?,
            // No audio host: nothing made, silence read.
            None if source.is_some() => (vec![f64::NEG_INFINITY; FFT_SIZE], f64::NEG_INFINITY, 48000.0),
            None => return Err(not_a_node()),
        };

        // Bass, Mid and High: each band's bins averaged, 0 at −100 dB, 1 at 0 dB.
        let bin_hz = rate / (2.0 * fft.len() as f64);
        let [bass, mid, high] = band_bins(fft.len() as f64, bin_hz, wide).map(|(start, end)| {
            let mut sum = 0.0;
            let mut i = start;
            while i < end {
                sum += fft.get(i as usize).copied().unwrap_or(f64::NAN) + 100.0;
                i += 1.0;
            }
            js_max(0.0, sum / js_max(1.0, end - start) / 100.0)
        });

        let mut level = level;
        // The clock read only now: not when the input threw.
        if attack > 0.0 || release > 0.0 {
            let now = ctx.performance_now();
            let env = self.env.get_or_insert((f64::NAN, now));
            env.0 = follow_level(env.0, level, (now - env.1) / 1000.0, attack, release);
            env.1 = now;
            level = env.0;
        }
        let spectrum = spectrum_bands(&fft, 32).into_iter().map(Value::Num).collect();
        Ok(outputs([
            ("level", Value::Num(level)),
            ("bass", Value::Num(bass)),
            ("mid", Value::Num(mid)),
            ("high", Value::Num(high)),
            ("spectrum", Value::array(spectrum)),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        self.env = None;
    }
}

/// `beat-detect`'s `beatState` entry: made at its first frame with audio, cleared on Stop and
/// on delete.
#[derive(Default)]
struct Beat {
    last_energy: f64,
    threshold: f64,
    last_beat_time: f64,
    bpm: f64,
    beat_times: Vec<f64>,
}

/// `beat-detect`: a beat where the bass's energy jumps over an adaptive threshold, and the tempo
/// from the last ten beats.
#[derive(Default)]
pub struct BeatDetect {
    state: Option<Beat>,
}

impl Node for BeatDetect {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        // Taken as they are: the arithmetic below coerces them as JS's does.
        let sensitivity = to_number(&ctx.control_or("sensitivity", Value::Num(1.5)));
        let min_interval = to_number(&ctx.control_or("minInterval", Value::Num(200.0)));
        let decay = to_number(&ctx.control_or("decayRate", Value::Num(0.95)));
        if !audio.truthy() {
            return Ok(outputs([("beat", Value::Bool(false)), ("bpm", Value::Num(0.0)), ("energy", Value::Num(0.0))]));
        }
        let id = ctx.node_id.to_owned();
        let source = audio_node(&audio).map(str::to_owned);
        let (state, net, _) = ctx.shared_net::<Audio>();
        let bins = match net {
            Some(net) => {
                let fft =
                    state.node_or(net, format!("{id}_fft"), |net| net.audio_new("FFT", &Value::Num(FFT_SIZE as f64)));
                feed(state, net, &id, source.as_deref(), &[&fft])?;
                net.audio_read(&fft, FFT_SIZE)
            }
            None if source.is_some() => vec![f64::NEG_INFINITY; FFT_SIZE],
            None => return Err(not_a_node()),
        };
        let now = ctx.performance_now();
        let st = self.state.get_or_insert_with(Beat::default);

        // The bass's energy: each bin's dB above −100, quieter none, as an RMS over 100.
        let bass_end = (bins.len() as f64 * 0.15).floor();
        let mut energy = 0.0;
        let mut i = 0.0;
        while i < bass_end {
            let val = js_max(0.0, bins[i as usize] + 100.0);
            energy += val * val;
            i += 1.0;
        }
        energy = (energy / js_max(1.0, bass_end)).sqrt() / 100.0;

        st.threshold = st.threshold * decay + energy * (1.0 - decay);
        let is_beat =
            energy > st.threshold * sensitivity && energy > st.last_energy && now - st.last_beat_time > min_interval;
        if is_beat {
            st.last_beat_time = now;
            // After a gap longer than any beat (2 s) the tempo starts afresh.
            if st.beat_times.last().is_some_and(|last| now - last > 2000.0) {
                st.beat_times.clear();
            }
            st.beat_times.push(now);
            if st.beat_times.len() > 10 {
                st.beat_times.remove(0);
            }
            if st.beat_times.len() >= 2 {
                let intervals: Vec<f64> = st.beat_times.windows(2).map(|w| w[1] - w[0]).collect();
                let avg = intervals.iter().fold(0.0, |a, b| a + b) / intervals.len() as f64;
                st.bpm = js_round(60000.0 / avg);
                if st.bpm < 60.0 {
                    st.bpm *= 2.0;
                }
                if st.bpm > 200.0 {
                    st.bpm = js_round(st.bpm / 2.0);
                }
            }
        }
        st.last_energy = energy;
        Ok(outputs([("beat", Value::Bool(is_beat)), ("bpm", Value::Num(st.bpm)), ("energy", Value::Num(energy))]))
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        self.state = None;
    }
}

/// `audio.connect(fft)` on something that isn't an audio node.
fn not_a_node() -> NodeError {
    NodeError::new("audio.connect is not a function")
}

/// `source` into `into` (the node's analysers), when it isn't what they're fed already. What isn't
/// a node never is (`prevInput !== audio`): it throws once the previous input is let go, and that
/// is let go again each frame, being still the one kept.
fn feed(state: &mut Audio, net: &mut dyn Net, id: &str, source: Option<&str>, into: &[&str]) -> Result<(), NodeError> {
    let key = format!("{id}_input");
    let prev = state.nodes.get(&key).cloned();
    if source.is_none() || prev.as_deref() != source {
        if let Some(prev) = &prev {
            for to in into {
                net.audio_disconnect(prev, Some(to));
            }
        }
        let src = source.ok_or_else(not_a_node)?;
        for to in into {
            net.audio_connect(src, to, 0, 0);
        }
        state.nodes.insert(key, src.to_owned());
    }
    Ok(())
}

/// The FFT and meter made (once) and fed `source`, then read: the FFT's bins, the meter's level
/// and the context's sample rate.
fn read(
    state: &mut Audio,
    net: &mut dyn Net,
    id: &str,
    source: Option<&str>,
    smoothing: f64,
) -> Result<(Vec<f64>, f64, f64), NodeError> {
    let fft = state.node_or(net, format!("{id}_fft"), |net| net.audio_new("FFT", &Value::Num(FFT_SIZE as f64)));
    // Set as it's made, and again whenever the control moves.
    state.set_param(net, &fft, "smoothing", smoothing);
    let meter = state.node_or(net, format!("{id}_meter"), |net| net.audio_new("Meter", &Value::Null));
    feed(state, net, id, source, &[&fft, &meter])?;
    let bins = net.audio_read(&fft, FFT_SIZE);
    let level = net.audio_read(&meter, 1).first().copied().unwrap_or(f64::NAN);
    Ok((bins, level, net.audio_sample_rate()))
}

/// Version 2 (1.15): Bands. A node saved before it keeps the split it was tuned with, Wide (new
/// nodes start Musical).
pub fn migrate(data: &Map, from: u32) -> Map {
    let mut out = data.clone();
    if from >= 2 || data.get("bands").is_some_and(|b| !matches!(b, Value::Undefined)) {
        return out;
    }
    out.insert("bands".into(), Value::Str("wide".into()));
    out
}

/// Audio Analyzer's follower steps by `Math.exp`, the platform libm's in V8.
pub const NODES: &[Ported] = &[
    Ported::new::<AudioAnalyzer>("audio-analyzer").parity(Parity::Ulps(4)).migrate(migrate),
    Ported::new::<BeatDetect>("beat-detect"),
];
