//! The insert effects: `gain`, `filter`, `audio-distortion`, `audio-bitcrusher`,
//! `audio-compressor` (one Tone node each, in `audioNodes`, fed by `connectEffectInput`),
//! `parametric-eq` (three peaking filters in a chain, in `parametricEqState`) and `svf-filter` (four
//! filters side by side, with an optional drive, in `svfState`): registry/audio/<id>/node.ts.

use super::tone::{control, no_audio, options, unit, wired_or};
use super::{Audio, audio_node, audio_value, feed, not_a_node};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, to_number};

/// How a knob is written: a param or a property through `setParam`/`setProp` (when `Object.is`
/// says it changed from what was last written), or a property when it's `!==` what the node has.
enum Knob {
    Set(&'static str, Value),
    Differs(&'static str, Value),
}

/// An insert effect on the node's input: none without one; else the Tone node made once
/// (`getOrCreateNode`), its knobs written in order, then fed the input (`connectEffectInput`).
fn insert(ctx: &mut Ctx<'_>, kind: &str, made: &Value, knobs: Vec<Knob>) -> Result<Option<String>, NodeError> {
    let audio = ctx.input("audio").clone();
    if !audio.truthy() {
        return Ok(None);
    }
    let id = ctx.node_id.to_owned();
    let source = audio_node(&audio).map(str::to_owned);
    let (state, net, _) = ctx.shared_net::<Audio>();
    let Some(net) = net else { return Ok(None) };
    let mut fresh = false;
    let node = state.node_or(net, id.clone(), |net| {
        fresh = true;
        net.audio_new(kind, made)
    });
    let k = state.knobs(&node);
    for knob in knobs {
        match knob {
            Knob::Set(what, v) => k.param(net, &node, what, v),
            Knob::Differs(what, v) => {
                // Made with it: as it stands on the first frame.
                if fresh {
                    k.made(what, v.clone());
                }
                k.prop(net, &node, what, v);
            }
        }
    }
    feed(state, net, &id, source.as_deref(), &[&node])?;
    Ok(Some(node))
}

fn out(node: Option<String>) -> Outputs {
    node.map_or_else(no_audio, |n| outputs([("audio", audio_value(Some(n)))]))
}

/// `gain`: a `Gain`, its gain as wired or set.
#[derive(Default)]
pub struct GainNode;

impl Node for GainNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let gain = wired_or(ctx, "gain", 1.0);
        Ok(out(insert(ctx, "Gain", &gain.clone(), vec![Knob::Set("gain", gain)])?))
    }
}

/// `filter`: a `Filter`, its Q held to 0.0001…100 (0 or not a number is 0.0001).
#[derive(Default)]
pub struct Filter;

impl Node for Filter {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let frequency = wired_or(ctx, "frequency", 1000.0);
        let q = ctx.num("Q", 1.0);
        let q = Value::Num(js_min(100.0, js_max(0.0001, if q == 0.0 || q.is_nan() { 0.0001 } else { q })));
        let kind = ctx.control_or("type", Value::from("lowpass"));
        let made = options(&[("frequency", frequency.clone()), ("type", kind.clone()), ("Q", q.clone())]);
        let knobs = vec![Knob::Set("frequency", frequency), Knob::Set("Q", q), Knob::Differs("type", kind)];
        Ok(out(insert(ctx, "Filter", &made, knobs)?))
    }
}

/// `audio-distortion`: a `Distortion` (its amount a property: setting it rebuilds the curve).
#[derive(Default)]
pub struct Distortion;

impl Node for Distortion {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let amount = wired_or(ctx, "amount", 0.4);
        let wet = Value::Num(unit(ctx, "wet", 1.0, 1.0));
        let made = options(&[("distortion", amount.clone()), ("wet", wet.clone())]);
        Ok(out(insert(ctx, "Distortion", &made, vec![Knob::Set("distortion", amount), Knob::Set("wet", wet)])?))
    }
}

/// `audio-bitcrusher`: a `BitCrusher`.
#[derive(Default)]
pub struct BitCrusher;

impl Node for BitCrusher {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let bits = wired_or(ctx, "bits", 4.0);
        let wet = Value::Num(unit(ctx, "wet", 1.0, 1.0));
        let made = options(&[("bits", bits.clone())]);
        Ok(out(insert(ctx, "BitCrusher", &made, vec![Knob::Set("bits", bits), Knob::Set("wet", wet)])?))
    }
}

/// `audio-compressor`: a `Compressor`, its ratio held to 1…20; `reduction` read from it.
#[derive(Default)]
pub struct Compressor;

impl Node for Compressor {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let threshold = wired_or(ctx, "threshold", -24.0);
        let ratio = ctx.num("ratio", 4.0);
        let ratio = Value::Num(js_min(20.0, js_max(1.0, if ratio == 0.0 || ratio.is_nan() { 1.0 } else { ratio })));
        let attack = control(ctx, "attack", 0.003);
        let release = control(ctx, "release", 0.25);
        let knee = control(ctx, "knee", 30.0);
        let made = options(&[
            ("threshold", threshold.clone()),
            ("ratio", ratio.clone()),
            ("attack", attack.clone()),
            ("release", release.clone()),
            ("knee", knee.clone()),
        ]);
        let knobs = vec![
            Knob::Set("threshold", threshold),
            Knob::Set("ratio", ratio),
            Knob::Set("attack", attack),
            Knob::Set("release", release),
            Knob::Set("knee", knee),
        ];
        let Some(comp) = insert(ctx, "Compressor", &made, knobs)? else {
            return Ok(outputs([("audio", Value::Null), ("reduction", Value::Num(0.0))]));
        };
        let net = ctx.net().expect("insert made it through the net");
        let reduction = net.audio_read(&comp, 1).first().copied().unwrap_or(0.0);
        Ok(outputs([("audio", audio_value(Some(comp))), ("reduction", Value::Num(reduction))]))
    }
}

/// A Parametric EQ's three peaking filters, chained, and what's wired into the first.
pub struct Bands {
    bands: [String; 3],
    input: Option<String>,
}

impl Bands {
    /// As `disposeAllAudioNodes` and `gcAudioState` let them go: each band disposed (its input
    /// left wired to the first).
    pub fn dispose(&self, net: &mut dyn Net) {
        for b in &self.bands {
            net.audio_dispose(b);
        }
    }
}

/// `parametric-eq`: three peaking bands, each with frequency, gain and Q as set.
#[derive(Default)]
pub struct ParametricEq;

impl Node for ParametricEq {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let bands: Vec<[Value; 3]> = [(1, 200.0), (2, 1000.0), (3, 5000.0)]
            .into_iter()
            .map(|(i, f)| {
                [
                    control(ctx, &format!("freq{i}"), f),
                    control(ctx, &format!("gain{i}"), 0.0),
                    control(ctx, &format!("q{i}"), 1.0),
                ]
            })
            .collect();
        let audio = ctx.input("audio").clone();
        if !audio.truthy() {
            return Ok(no_audio());
        }
        let id = ctx.node_id.to_owned();
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(no_audio()) };
        if !state.eq.contains_key(&id) {
            let made: Vec<String> = bands
                .iter()
                .map(|[f, g, q]| {
                    let o = options(&[
                        ("type", Value::from("peaking")),
                        ("frequency", f.clone()),
                        ("Q", q.clone()),
                        ("gain", g.clone()),
                    ]);
                    net.audio_new("Filter", &o)
                })
                .collect();
            net.audio_connect(&made[0], &made[1], 0, 0);
            net.audio_connect(&made[1], &made[2], 0, 0);
            let bands = [made[0].clone(), made[1].clone(), made[2].clone()];
            state.eq.insert(id.clone(), Bands { bands, input: None });
        }
        let names = state.eq[&id].bands.clone();
        for (name, [f, g, q]) in names.iter().zip(bands) {
            state.set_param(net, name, "frequency", f);
            state.set_param(net, name, "Q", q);
            state.set_param(net, name, "gain", g);
        }
        let eq = state.eq.get_mut(&id).expect("made above");
        let source = audio_node(&audio);
        if source.is_none() || eq.input.as_deref() != source {
            if let Some(prev) = &eq.input {
                net.audio_disconnect(prev, Some(&names[0]));
            }
            let src = source.ok_or_else(|| not_a_node("audio"))?;
            net.audio_connect(src, &names[0], 0, 0);
            eq.input = Some(src.to_owned());
        }
        Ok(outputs([("audio", audio_value(Some(names[2].clone())))]))
    }
}

/// A State Variable Filter's four filters, its drive (when on) and what's wired in.
pub struct Svf {
    filters: [String; 4],
    drive: Option<String>,
    input: Option<String>,
}

impl Svf {
    /// As `disposeAllAudioNodes` and `gcAudioState` let it go: the four, then the drive.
    pub fn dispose(&self, net: &mut dyn Net) {
        for f in &self.filters {
            net.audio_dispose(f);
        }
        if let Some(d) = &self.drive {
            net.audio_dispose(d);
        }
    }
}

const SVF_OUTPUTS: [&str; 4] = ["lowpass", "highpass", "bandpass", "notch"];

/// `svf-filter`: one input through four filters at once (each an output), with an optional drive
/// (a `Distortion`) before them. Resonance 0–1 is Q 0.5–20.
#[derive(Default)]
pub struct SvfFilter;

impl Node for SvfFilter {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let cutoff = wired_or(ctx, "cutoff", 1000.0);
        let resonance = wired_or(ctx, "resonance", 0.5);
        let drive = control(ctx, "drive", 0.0);
        let q = Value::Num(0.5 + to_number(&resonance) * 19.5);
        let none = || outputs(SVF_OUTPUTS.map(|k| (k, Value::Null)));
        if !audio.truthy() {
            return Ok(none());
        }
        let id = ctx.node_id.to_owned();
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(none()) };
        let driven = to_number(&drive) > 0.0;
        if !state.svf.contains_key(&id) {
            let filters = SVF_OUTPUTS.map(|kind| {
                let o = options(&[("type", Value::from(kind)), ("frequency", cutoff.clone()), ("Q", q.clone())]);
                net.audio_new("Filter", &o)
            });
            let drive = driven.then(|| net.audio_new("Distortion", &drive));
            state.svf.insert(id.clone(), Svf { filters, drive, input: None });
        }
        let filters = state.svf[&id].filters.clone();
        for f in &filters {
            state.set_param(net, f, "frequency", cutoff.clone());
            state.set_param(net, f, "Q", q.clone());
        }
        let had_drive = state.svf[&id].drive.is_some();
        if driven {
            let d = match state.svf[&id].drive.clone() {
                Some(d) => d,
                None => {
                    let d = net.audio_new("Distortion", &drive);
                    state.svf.get_mut(&id).expect("made above").drive = Some(d.clone());
                    d
                }
            };
            state.set_param(net, &d, "distortion", drive);
        } else if let Some(d) = state.svf.get_mut(&id).expect("made above").drive.take() {
            // Turned off: let go of and disposed.
            net.audio_disconnect(&d, None);
            net.audio_dispose(&d);
        }
        let svf = state.svf.get_mut(&id).expect("made above");
        let has_drive = svf.drive.is_some();
        let source = audio_node(&audio);
        if source.is_none() || svf.input.as_deref() != source || had_drive != has_drive {
            // Let go of from what it fed: the drive when that was on and still is, else the four.
            if let Some(prev) = &svf.input {
                match (&svf.drive, had_drive) {
                    (Some(d), true) => net.audio_disconnect(prev, Some(d)),
                    _ => {
                        for f in &filters {
                            net.audio_disconnect(prev, Some(f));
                        }
                    }
                }
            }
            let src = source.ok_or_else(|| not_a_node("audio"))?;
            match &svf.drive {
                Some(d) => {
                    net.audio_connect(src, d, 0, 0);
                    for f in &filters {
                        net.audio_connect(d, f, 0, 0);
                    }
                }
                None => {
                    for f in &filters {
                        net.audio_connect(src, f, 0, 0);
                    }
                }
            }
            svf.input = Some(src.to_owned());
        }
        Ok(outputs([
            ("lowpass", audio_value(Some(filters[0].clone()))),
            ("highpass", audio_value(Some(filters[1].clone()))),
            ("bandpass", audio_value(Some(filters[2].clone()))),
            ("notch", audio_value(Some(filters[3].clone()))),
        ]))
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<GainNode>("gain"),
    Ported::new::<Filter>("filter"),
    Ported::new::<Distortion>("audio-distortion"),
    Ported::new::<BitCrusher>("audio-bitcrusher"),
    Ported::new::<Compressor>("audio-compressor"),
    Ported::new::<ParametricEq>("parametric-eq"),
    Ported::new::<SvfFilter>("svf-filter"),
];
