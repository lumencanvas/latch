//! `audio-duck` (registry/audio/audio-duck): the music's gain shaped from the key's envelope at
//! audio rate (a `Follower` into a `WaveShaper` into a `Gain`'s gain), a `Meter` for how far.
//! And `wavetable`: an `Oscillator`, its custom waveform a `PeriodicWave` from a DFT.

use super::tone::options;
use super::{Audio, Knobs, audio_node, audio_value};
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_pow, number_to_string, to_number};
use std::sync::Arc;

/// `dbToAmp` (audio-duck/logic.ts).
fn db_to_amp(db: f64) -> f64 {
    js_pow(10.0, db / 20.0)
}

/// `duckAmount(env, depth, thresholdDb)`: how much of the music is taken away.
pub fn duck_amount(env: f64, depth: f64, threshold_db: f64) -> f64 {
    let t = db_to_amp(threshold_db);
    let x = js_min(1.0, js_max(0.0, (env.abs() - t) / (3.0 * t)));
    let eased = x * x * (3.0 - 2.0 * x);
    js_min(1.0, js_max(0.0, depth)) * eased
}

/// `duckGain`: the gain the music gets.
pub fn duck_gain(env: f64, depth: f64, threshold_db: f64) -> f64 {
    1.0 - duck_amount(env, depth, threshold_db)
}

/// `WaveShaper.setMap(mapping, length)`: `mapping((i / (len - 1)) * 2 - 1)` per point, as f32.
fn curve(depth: f64, threshold: f64) -> Value {
    const LEN: usize = 4096;
    let len = LEN as f64;
    Value::F32(Arc::new(
        (0..LEN).map(|i| duck_gain((i as f64 / (len - 1.0)) * 2.0 - 1.0, depth, threshold) as f32).collect(),
    ))
}

/// The duck's graph nodes, and what's wired in.
struct Rig {
    gain: String,
    follower: String,
    shaper: String,
    meter: String,
    audio: Option<String>,
    key: Option<String>,
    curve: String,
    knobs: Knobs,
}

#[derive(Default)]
pub struct AudioDuck {
    rig: Option<Rig>,
}

/// `audio?.connect(into)`: null and undefined skip, anything else not a node throws.
fn wire(net: &mut dyn Net, v: &Value, into: &str, name: &str) -> Result<Option<String>, NodeError> {
    if v.is_nullish() {
        return Ok(None);
    }
    let src = audio_node(v).ok_or_else(|| NodeError::new(format!("{name}?.connect is not a function")))?;
    net.audio_connect(src, into, 0, 0);
    Ok(Some(src.to_owned()))
}

/// `r.x !== v`, with what's kept a node or none (null).
fn changed(kept: &Option<String>, v: &Value) -> bool {
    match (kept, audio_node(v)) {
        (Some(k), Some(n)) => k != n,
        (None, _) => !matches!(v, Value::Null),
        (Some(_), None) => true,
    }
}

impl Node for AudioDuck {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = match ctx.input("audio") {
            Value::Undefined => Value::Null,
            v => v.clone(),
        };
        let key = match ctx.input("key") {
            Value::Undefined => Value::Null,
            v => v.clone(),
        };
        let depth = js_min(1.0, js_max(0.0, ctx.num("depth", 0.75)));
        let threshold = js_min(0.0, js_max(-60.0, ctx.num("threshold", -30.0)));
        let release = js_min(2.0, js_max(0.01, ctx.num("release", 0.2)));
        let Some(net) = ctx.net() else { return Ok(outputs([("audio", Value::Null), ("amount", Value::Num(0.0))])) };

        let want = format!("{}|{}", number_to_string(depth), number_to_string(threshold));
        let r = self.rig.get_or_insert_with(|| {
            let gain = net.audio_new("Gain", &Value::Num(0.0));
            let follower = net.audio_new("Follower", &Value::Num(release));
            let shaper = net.audio_new("WaveShaper", &curve(depth, threshold));
            let meter =
                net.audio_new("Meter", &options(&[("normalRange", Value::Bool(true)), ("smoothing", Value::Num(0.5))]));
            net.audio_connect(&follower, &shaper, 0, 0);
            net.audio_connect(&follower, &meter, 0, 0);
            net.audio_connect(&shaper, &format!("{gain}.gain"), 0, 0);
            Rig { gain, follower, shaper, meter, audio: None, key: None, curve: want.clone(), knobs: Knobs::default() }
        });
        if r.curve != want {
            net.audio_set(&r.shaper, "curve", &curve(depth, threshold));
            r.curve = want;
        }
        r.knobs.param(net, &r.follower, "smoothing", Value::Num(release));

        // The one kept stays kept until another is wired: a throw at the connect leaves it, and it
        // is let go of again next frame.
        if changed(&r.audio, &audio) {
            if let Some(a) = &r.audio {
                net.audio_disconnect(a, Some(&r.gain));
            }
            r.audio = wire(net, &audio, &r.gain, "audio")?;
        }
        if changed(&r.key, &key) {
            if let Some(k) = &r.key {
                net.audio_disconnect(k, Some(&r.follower));
            }
            r.key = wire(net, &key, &r.follower, "key")?;
        }
        let env = if key.truthy() {
            let v = net.audio_read(&r.meter, 1).first().copied().unwrap_or(f64::NAN);
            if v.is_nan() || v == 0.0 { 0.0 } else { v }
        } else {
            0.0
        };
        let out = if audio.truthy() { audio_value(Some(r.gain.clone())) } else { Value::Null };
        Ok(outputs([("audio", out), ("amount", Value::Num(duck_amount(env, depth, threshold)))]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(r) = self.rig.take() {
            if let Some(a) = &r.audio {
                net.audio_disconnect(a, Some(&r.gain));
            }
            if let Some(k) = &r.key {
                net.audio_disconnect(k, Some(&r.follower));
            }
            for n in [&r.shaper, &r.follower, &r.meter, &r.gain] {
                net.audio_dispose(n);
            }
        }
    }
}

// ── wavetable ──

/// `wavetableState`'s entry: the started oscillator and what it was last given.
pub struct Wavetable {
    pub osc: String,
    last_preset: Value,
    last_waveform: Option<Vec<Value>>,
}

impl Wavetable {
    pub fn dispose(self, net: &mut dyn Net) {
        net.audio_dispose(&self.osc);
    }
}

/// `Tone.gainToDb(gain)`: `20 * Math.log10(gain)`, the value coerced as JS does.
fn gain_to_db(v: &Value) -> f64 {
    20.0 * latch_value::math::log10(to_number(v))
}

/// `Math.abs(v - waveform[i]) > 0.001`, `-` coercing both sides.
fn moved(a: &Value, b: &Value) -> bool {
    (to_number(a) - to_number(b)).abs() > 0.001
}

#[derive(Default)]
pub struct WavetableNode;

impl Node for WavetableNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `inputs.get('frequency') ?? controls.get('frequency') ?? 440`, as given.
        let frequency = match ctx.input("frequency") {
            v if !v.is_nullish() => v.clone(),
            _ => ctx.control_or("frequency", Value::Num(440.0)),
        };
        let volume = ctx.control_or("volume", Value::Num(0.5));
        let preset = ctx.control_or("preset", Value::from("sine"));
        let waveform = ctx.control_or("waveform", Value::Null);
        let id = ctx.node_id.to_owned();
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(outputs([("audio", Value::Null)])) };
        if !state.wavetable.contains_key(&id) {
            let made = options(&[
                ("frequency", frequency.clone()),
                ("type", preset.clone()),
                ("volume", Value::Num(gain_to_db(&volume))),
            ]);
            let osc = net.audio_new("Oscillator", &made);
            net.audio_call(&osc, "start");
            state.wavetable.insert(id.clone(), Wavetable { osc, last_preset: preset.clone(), last_waveform: None });
        }
        let osc = state.wavetable[&id].osc.clone();
        let knobs = state.knobs(&osc);
        knobs.param(net, &osc, "frequency", frequency);
        knobs.param(net, &osc, "volume", Value::Num(gain_to_db(&volume)));
        let w = state.wavetable.get_mut(&id).expect("made above");
        if !matches!(&preset, Value::Str(s) if s.as_str() == "custom") {
            if !latch_value::strict_eq(&w.last_preset, &preset) {
                net.audio_set(&osc, "type", &preset);
                w.last_preset = preset;
                w.last_waveform = None;
            }
        } else if let Some(points) = wave_points(&waveform) {
            let changed = match &w.last_waveform {
                None => true,
                Some(last) => last.len() != points.len() || last.iter().zip(&points).any(|(a, b)| moved(a, b)),
            };
            if changed {
                let (real, imag) = dft(&points);
                let wave = net.audio_new("PeriodicWave", &options(&[("real", real), ("imag", imag)]));
                net.audio_set(&osc, "periodicWave", &Value::from(wave.as_str()));
                w.last_waveform = Some(points);
                w.last_preset = Value::from("custom");
            }
        }
        Ok(outputs([("audio", audio_value(Some(osc)))]))
    }
}

/// `waveform && waveform.length >= 2`: an array's items, or a string's UTF-16 units as
/// one-unit strings (what `waveform[t]` reads); None for anything else or too short.
fn wave_points(v: &Value) -> Option<Vec<Value>> {
    let points: Vec<Value> = match v {
        Value::Array(a) => a.iter().cloned().collect(),
        Value::Str(s) => s.encode_utf16().map(|u| Value::from(String::from_utf16_lossy(&[u]).as_str())).collect(),
        _ => return None,
    };
    (points.len() >= 2).then_some(points)
}

/// The waveform's DFT, as the node sums it: `real[k]`, `imag[k]` for k = 0 … n / 2, each sum
/// over t of `waveform[t] * cos/sin(2π k t / n)`, divided by n, stored as f32 (an odd n's
/// `new Float32Array(n / 2 + 1)` is cut to a whole length, as the loop's k are).
fn dft(points: &[Value]) -> (Value, Value) {
    let n = points.len() as f64;
    let samples: Vec<f64> = points.iter().map(to_number).collect();
    let mut real = Vec::new();
    let mut imag = Vec::new();
    let mut k = 0.0;
    while k <= n / 2.0 {
        let (mut re, mut im) = (0.0, 0.0);
        for (t, x) in samples.iter().enumerate() {
            let angle = (2.0 * std::f64::consts::PI * k * t as f64) / n;
            re += x * latch_value::math::cos(angle);
            im += x * latch_value::math::sin(angle);
        }
        real.push((re / n) as f32);
        imag.push((im / n) as f32);
        k += 1.0;
    }
    (Value::F32(Arc::new(real)), Value::F32(Arc::new(imag)))
}

/// The duck's level is `Math.pow` (dB to amplitude): within a few ulps, as the other Tone nodes
/// are. Wavetable's DFT sums `Math.cos` and `Math.sin`, whose last bits V8 and libm (and Node 22
/// and 24) don't agree on, and its terms cancel to ~1e-17 for a pure tone: that noise is all last
/// bits, so its numbers are compared within 2.5e-7 of max(1, |x|) (two f32 ulps at 1).
pub const NODES: &[Ported] = &[
    Ported::new::<AudioDuck>("audio-duck").parity(Parity::Ulps(4)),
    Ported::new::<WavetableNode>("wavetable").parity(Parity::Relative(2.5e-7)),
];
