//! The nodes that are a Tone.js node or two with their knobs: `audio-delay` (`FeedbackDelay`),
//! `reverb`, `audio-noise`, `panner-3d`, `mixer`, `oscillator` and the envelopes
//! (registry/audio/<id>/node.ts, `envelopeExecutor` in shared.ts). Each makes its nodes through
//! the host ([`Net::audio_new`]) and sets what they're given as given.

use super::{Audio, Knobs, audio_node, audio_value, feed, level_to_db, not_a_node};
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, to_number};
use latch_value::{Map, Value};

/// `ctx.inputs.get(id) ?? ctx.controls.get(id) ?? fallback`, as given.
pub(super) fn wired_or(ctx: &Ctx<'_>, id: &str, fallback: f64) -> Value {
    match ctx.input(id) {
        v if !v.is_nullish() => v.clone(),
        _ => ctx.control_or(id, Value::Num(fallback)),
    }
}

/// `ctx.controls.get(id) ?? fallback`, as given.
pub(super) fn control(ctx: &Ctx<'_>, id: &str, fallback: f64) -> Value {
    ctx.control_or(id, Value::Num(fallback))
}

/// `Math.min(max, Math.max(0, ctx.num(id, fallback) || 0))`.
pub(super) fn unit(ctx: &Ctx<'_>, id: &str, fallback: f64, max: f64) -> f64 {
    let n = ctx.num(id, fallback);
    js_min(max, js_max(0.0, if n == 0.0 || n.is_nan() { 0.0 } else { n }))
}

pub(super) fn options(pairs: &[(&str, Value)]) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert((*k).into(), v.clone());
    }
    Value::object(m)
}

pub(super) fn no_audio() -> Outputs {
    outputs([("audio", Value::Null)])
}

/// `audio-delay`: a `FeedbackDelay` on its input, feedback kept under 1 so it dies away.
#[derive(Default)]
pub struct AudioDelay;

impl Node for AudioDelay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let delay_time = wired_or(ctx, "time", 0.25);
        let feedback = Value::Num(unit(ctx, "feedback", 0.5, 0.95));
        let wet = Value::Num(unit(ctx, "wet", 0.5, 1.0));
        if !audio.truthy() {
            return Ok(no_audio());
        }
        let id = ctx.node_id.to_owned();
        let source = audio_node(&audio).map(str::to_owned);
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(no_audio()) };
        let made = options(&[("delayTime", delay_time.clone()), ("feedback", feedback.clone()), ("wet", wet.clone())]);
        let delay = state.node_or(net, id.clone(), |net| net.audio_new("FeedbackDelay", &made));
        state.set_param(net, &delay, "delayTime", delay_time);
        state.set_param(net, &delay, "feedback", feedback);
        state.set_param(net, &delay, "wet", wet);
        feed(state, net, &id, source.as_deref(), &[&delay])?;
        Ok(outputs([("audio", audio_value(Some(delay)))]))
    }
}

/// `reverb`: a `Reverb` on its input. Its decay and pre-delay are set only when they change (each
/// renders a new impulse response).
#[derive(Default)]
pub struct Reverb;

impl Node for Reverb {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let decay = control(ctx, "decay", 1.5);
        let wet = Value::Num(unit(ctx, "wet", 0.5, 1.0));
        let pre_delay = control(ctx, "preDelay", 0.01);
        if !audio.truthy() {
            return Ok(no_audio());
        }
        let id = ctx.node_id.to_owned();
        let source = audio_node(&audio).map(str::to_owned);
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(no_audio()) };
        let made = options(&[("decay", decay.clone()), ("wet", wet.clone()), ("preDelay", pre_delay.clone())]);
        let mut fresh = false;
        let reverb = state.node_or(net, id.clone(), |net| {
            fresh = true;
            net.audio_new("Reverb", &made)
        });
        let knobs = state.knobs(&reverb);
        if fresh {
            knobs.made("decay", decay.clone());
            knobs.made("preDelay", pre_delay.clone());
        }
        knobs.prop(net, &reverb, "decay", decay);
        knobs.prop(net, &reverb, "preDelay", pre_delay);
        knobs.param(net, &reverb, "wet", wet);
        feed(state, net, &id, source.as_deref(), &[&reverb])?;
        Ok(outputs([("audio", audio_value(Some(reverb)))]))
    }
}

/// The noise colours `audio-noise` switches between (another is made with, never switched to).
const COLOURS: [&str; 3] = ["white", "pink", "brown"];

/// `audio-noise`: a started `Noise` source, its own (`noiseState`: stopped and freed on Stop and
/// delete).
#[derive(Default)]
pub struct AudioNoise {
    noise: Option<(String, Knobs)>,
}

impl Node for AudioNoise {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let colour = ctx.str("color", "white");
        let on = ctx.bool("gate", true);
        let level = ctx.num("level", 0.3);
        let Some(net) = ctx.net() else { return Ok(no_audio()) };
        let (noise, knobs) = self.noise.get_or_insert_with(|| {
            let n = net.audio_new("Noise", &Value::from(colour.as_str()));
            net.audio_call(&n, "start");
            let mut k = Knobs::default();
            k.made("type", Value::from(colour.as_str()));
            (n, k)
        });
        if COLOURS.contains(&colour.as_str()) {
            knobs.prop(net, noise, "type", Value::from(colour.as_str()));
        }
        let db = if on { level_to_db(js_max(0.0, level)) } else { f64::NEG_INFINITY };
        knobs.param(net, noise, "volume", Value::Num(db));
        Ok(outputs([("audio", audio_value(Some(noise.clone())))]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some((n, _)) = self.noise.take() {
            net.audio_call(&n, "stop");
            net.audio_dispose(&n);
        }
    }
}

/// An input kept on a node of one's own (`strip.source`, `s.source`): `source !== kept` as JS's
/// `!==` has it, the kept one being a node or none.
fn same_source(input: &Value, kept: Option<&str>) -> bool {
    match (audio_node(input), kept) {
        (Some(a), Some(b)) => a == b,
        (None, None) => matches!(input, Value::Null | Value::Undefined),
        _ => false,
    }
}

/// `if (source !== kept) { unwire; if (source) { source.connect(into); kept = source } }`.
fn rewire(
    net: &mut dyn Net,
    input: &Value,
    kept: &mut Option<String>,
    into: &str,
    name: &str,
) -> Result<(), NodeError> {
    if same_source(input, kept.as_deref()) {
        return Ok(());
    }
    if let Some(k) = kept.take() {
        net.audio_disconnect(&k, Some(into));
    }
    if input.truthy() {
        let src = audio_node(input).ok_or_else(|| not_a_node(name))?;
        net.audio_connect(src, into, 0, 0);
        *kept = Some(src.to_owned());
    }
    Ok(())
}

/// `panner-3d`: its input placed around the listener (`Panner3D`), its own (`pannerState`).
#[derive(Default)]
pub struct Panner3d {
    panner: Option<(String, Knobs)>,
    source: Option<String>,
}

impl Node for Panner3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = ctx.input("audio").clone();
        let model = if ctx.str("model", "HRTF") == "equalpower" { "equalpower" } else { "HRTF" };
        let rolloff = js_max(0.0, ctx.num("rolloff", 1.0));
        let reference = js_max(0.01, ctx.num("refDistance", 1.0));
        let (x, y, z) = (ctx.num("x", 0.0), ctx.num("y", 0.0), ctx.num("z", -1.0));
        let Some(net) = ctx.net() else { return Ok(no_audio()) };
        let (panner, knobs) = self.panner.get_or_insert_with(|| {
            let made = options(&[("panningModel", Value::from("HRTF")), ("distanceModel", Value::from("inverse"))]);
            let p = net.audio_new("Panner3D", &made);
            let mut k = Knobs::default();
            k.made("panningModel", Value::from("HRTF"));
            k.made("rolloffFactor", Value::Num(1.0));
            k.made("refDistance", Value::Num(1.0));
            (p, k)
        });
        rewire(net, &input, &mut self.source, panner, "source")?;
        knobs.prop(net, panner, "panningModel", Value::from(model));
        knobs.prop(net, panner, "rolloffFactor", Value::Num(rolloff));
        knobs.prop(net, panner, "refDistance", Value::Num(reference));
        knobs.param(net, panner, "positionX", Value::Num(x));
        knobs.param(net, panner, "positionY", Value::Num(y));
        knobs.param(net, panner, "positionZ", Value::Num(z));
        let out = if input.truthy() { audio_value(Some(panner.clone())) } else { Value::Null };
        Ok(outputs([("audio", out)]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some((p, _)) = self.panner.take() {
            if let Some(s) = self.source.take() {
                net.audio_disconnect(&s, Some(&p));
            }
            net.audio_dispose(&p);
        }
    }
}

/// The mixer's channels.
const CHANNELS: [&str; 4] = ["a", "b", "c", "d"];

/// One channel: its fader and pan (`PanVol`), a meter after it, and what's wired in.
struct Strip {
    pan_vol: String,
    meter: String,
    knobs: Knobs,
    source: Option<String>,
}

/// `mixer`: four channels, each with level, pan, mute and solo, into one Gain (`mixerState`, its
/// own).
#[derive(Default)]
pub struct Mixer {
    state: Option<(Vec<Strip>, String, Knobs)>,
}

impl Node for Mixer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `audible`: muted channels never are; with any soloed, only the soloed ones.
        let settings: Vec<(f64, f64, bool, bool)> = CHANNELS
            .iter()
            .map(|ch| {
                (
                    ctx.num(&format!("level_{ch}"), 0.8),
                    ctx.num(&format!("pan_{ch}"), 0.0),
                    ctx.bool(&format!("mute_{ch}"), false),
                    ctx.bool(&format!("solo_{ch}"), false),
                )
            })
            .collect();
        let any_solo = settings.iter().any(|s| s.3);
        let inputs: Vec<Value> = CHANNELS.iter().map(|ch| ctx.input(ch).clone()).collect();
        let master = js_max(0.0, ctx.num("master", 1.0));
        let Some(net) = ctx.net() else {
            return Ok(outputs([("audio", Value::Null), ("levels", Value::array(Vec::new()))]));
        };
        let (strips, out, out_knobs) = self.state.get_or_insert_with(|| {
            let out = net.audio_new("Gain", &Value::Num(1.0));
            let strips = CHANNELS
                .iter()
                .map(|_| {
                    let pan_vol = net.audio_new("PanVol", &Value::array(vec![Value::Num(0.0), Value::Num(0.0)]));
                    let meter = net.audio_new(
                        "Meter",
                        &options(&[("normalRange", Value::Bool(true)), ("smoothing", Value::Num(0.8))]),
                    );
                    net.audio_connect(&pan_vol, &out, 0, 0);
                    net.audio_connect(&pan_vol, &meter, 0, 0);
                    Strip { pan_vol, meter, knobs: Knobs::default(), source: None }
                })
                .collect();
            (strips, out, Knobs::default())
        });
        let mut levels = Vec::new();
        for (i, strip) in strips.iter_mut().enumerate() {
            rewire(net, &inputs[i], &mut strip.source, &strip.pan_vol, "source")?;
            let (level, pan, mute, solo) = settings[i];
            let heard = !mute && (!any_solo || solo);
            let db = if heard { level_to_db(level) } else { f64::NEG_INFINITY };
            strip.knobs.param(net, &strip.pan_vol, "volume", Value::Num(db));
            strip.knobs.param(net, &strip.pan_vol, "pan", Value::Num(js_max(-1.0, js_min(1.0, pan))));
            levels.push(Value::Num(net.audio_read(&strip.meter, 1).first().copied().unwrap_or(0.0)));
        }
        out_knobs.param(net, out, "gain", Value::Num(master));
        Ok(outputs([("audio", audio_value(Some(out.clone()))), ("levels", Value::array(levels))]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some((strips, out, _)) = self.state.take() {
            for s in strips {
                if let Some(src) = &s.source {
                    net.audio_disconnect(src, Some(&s.pan_vol));
                }
                net.audio_dispose(&s.pan_vol);
                net.audio_dispose(&s.meter);
            }
            net.audio_dispose(&out);
        }
    }
}

/// `oscillator`: a started `Oscillator`, kept in `audioNodes`. Its volume is held to −96…6 dB.
#[derive(Default)]
pub struct Oscillator;

impl Node for Oscillator {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let frequency = wired_or(ctx, "frequency", 440.0);
        let detune = wired_or(ctx, "detune", 0.0);
        let waveform = ctx.control_or("waveform", Value::from("sine"));
        let volume = Value::Num(js_max(-96.0, js_min(6.0, to_number(&control(ctx, "volume", -6.0)))));
        let id = ctx.node_id.to_owned();
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(outputs([("audio", Value::Null), ("frequency", frequency)])) };
        let made = options(&[("frequency", frequency.clone()), ("type", waveform.clone()), ("volume", volume.clone())]);
        let mut fresh = false;
        let osc = state.node_or(net, id, |net| {
            fresh = true;
            let o = net.audio_new("Oscillator", &made);
            net.audio_call(&o, "start");
            o
        });
        let knobs = state.knobs(&osc);
        if fresh {
            knobs.made("type", waveform.clone());
        }
        knobs.param(net, &osc, "frequency", frequency.clone());
        knobs.param(net, &osc, "detune", detune);
        knobs.prop(net, &osc, "type", waveform);
        knobs.param(net, &osc, "volume", volume);
        Ok(outputs([("audio", audio_value(Some(osc))), ("frequency", frequency)]))
    }
}

/// `envelope` and `envelope-visual` (`envelopeExecutor`): an `AmplitudeEnvelope` in `audioNodes`,
/// attacked on the trigger's rising edge and released on the release input's (read from the inputs
/// alone: `release` is also the release time's control). Its stages are set when they change.
#[derive(Default)]
pub struct Envelope;

impl Node for Envelope {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let stages = [("attack", 0.01), ("decay", 0.1), ("sustain", 0.5), ("release", 0.3)]
            .map(|(k, d)| (k, control(ctx, k, d)));
        let trigger = ctx.input("trigger").clone();
        let release = ctx.input("release").clone();
        let attack_edge = ctx.rising_edge("trigger", &trigger);
        let release_edge = ctx.rising_edge("releaseTrigger", &release);
        let id = ctx.node_id.to_owned();
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(outputs([("envelope", Value::Null), ("value", Value::Undefined)])) };
        let made = options(&stages);
        let env = state.node_or(net, id, |net| net.audio_new("AmplitudeEnvelope", &made));
        let knobs = state.knobs(&env);
        for (k, v) in stages {
            knobs.param(net, &env, k, v);
        }
        if attack_edge {
            net.audio_call(&env, "triggerAttack");
        }
        if release_edge {
            net.audio_call(&env, "triggerRelease");
        }
        let value = net.audio_read(&env, 1).first().copied().unwrap_or(0.0);
        Ok(outputs([("envelope", audio_value(Some(env))), ("value", Value::Num(value))]))
    }
}

/// Noise and the mixer set dB levels from `Math.log10`, whose last bits libm and V8 can differ in
/// (latch-value's `math`).
pub const NODES: &[Ported] = &[
    Ported::new::<AudioDelay>("audio-delay"),
    Ported::new::<Reverb>("reverb"),
    Ported::new::<AudioNoise>("audio-noise").parity(Parity::Ulps(4)),
    Ported::new::<Panner3d>("panner-3d"),
    Ported::new::<Mixer>("mixer").parity(Parity::Ulps(4)),
    Ported::new::<Oscillator>("oscillator"),
    Ported::new::<Envelope>("envelope"),
    Ported::new::<Envelope>("envelope-visual"),
];
