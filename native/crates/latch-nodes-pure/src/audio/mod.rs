//! Audio nodes (registry/audio/): what they make of LATCH's audio graph and post to bellows'
//! kernel, through the host ([`Net::audio_new`] and the rest). The host plays it: a replay logs
//! it against the app's recording (tests/helpers/fakeAudio.ts), and latch-audio renders bellows'
//! kernel itself. See docs/agents/plans/N6_AUDIO_2026-12-17.md.
//!
//! An audio value on a wire is a handle to a node of that graph: `handle:audio#<name>`.

pub mod analysis;
pub mod analyzer;
mod articulators;
pub mod audio_code;
pub mod bellows;
pub mod clock;
pub mod defs;
pub mod duck;
pub mod effects;
pub mod granular;
pub mod input;
pub mod looper;
pub mod melody;
pub mod mouth;
pub mod params;
pub mod pattern;
pub mod pitch;
pub mod player;
pub mod sfz;
pub mod singer;
pub mod soundfont;
pub mod stems;
pub mod tap;
pub mod to_midi;
pub mod tone;
pub mod tuning;
pub mod worker_job;
pub mod workstation;

use indexmap::IndexMap;
use latch_core::net::{Net, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_pow, js_round, to_number};
use latch_value::{Value, same_value, strict_eq};
use std::collections::HashMap;

const HANDLE: &str = "handle:audio#";

/// The graph node an audio value is, if it is one.
pub fn audio_node(v: &Value) -> Option<&str> {
    match v {
        Value::Opaque(h) => h.strip_prefix(HANDLE),
        _ => None,
    }
}

/// An audio value for graph node `name`.
pub fn audio_value(name: Option<String>) -> Value {
    name.map_or(Value::Null, |n| Value::Opaque(format!("{HANDLE}{n}")))
}

/// `audioNodeBaseId(key)`: the node a key of `audioNodes` belongs to.
fn base_id(key: &str) -> &str {
    for suffix in ["_meter", "_gain", "_input", "_fft", "_output"] {
        if let Some(base) = key.strip_suffix(suffix) {
            return base;
        }
    }
    key
}

/// The audio nodes' shared state, its hooks in the app's order: registry/audio/shared.ts
/// (`audio`), then bellowsManager (`bellows`), then fxManager (`bellows-fx`).
#[derive(Default)]
pub struct Audio {
    /// `audioNodes`: key to graph node, in the order set.
    nodes: IndexMap<String, String>,
    /// `lastWritten` (`setParam`) and the properties set, of each graph node in `nodes`.
    knobs: HashMap<String, Knobs>,
    pub bellows: bellows::Manager,
    /// `parametricEqState`: each Parametric EQ's three bands and its input, disposed after
    /// `audioNodes` (Stop, and in `gcAudioState`).
    eq: IndexMap<String, effects::Bands>,
    /// `svfState`: each SVF Filter's four filters and drive, disposed after `audioNodes` and
    /// before the EQs.
    svf: IndexMap<String, effects::Svf>,
    /// `pitchState`: each Pitch Detect's analyser, let go of after the SVF filters and before the
    /// EQs.
    pitch: IndexMap<String, pitch::PitchState>,
    /// `wavetableState`: each Wavetable's oscillator, disposed after the EQs.
    wavetable: IndexMap<String, duck::Wavetable>,
    /// The Bellows Workstations (workstationManager.ts), their hooks after bellows' and the fx's.
    pub workstations: workstation::Workstations,
    /// The voice nodes' singers (singerManager.ts), their hooks after the Workstations'.
    pub singers: singer::Singers,
    /// Bellows Granular's nodes and files (granularManager.ts), their hooks after the singers'.
    pub granulars: granular::Granulars,
    /// Bellows SoundFont's nodes and fonts (soundfontManager.ts), their hooks after Granular's.
    pub soundfonts: soundfont::Soundfonts,
    /// SFZ Instrument's nodes and instruments (sfzManager.ts), their hooks after SoundFont's.
    pub sfzs: sfz::Sfzs,
    /// Audio Input's `micFailedAt`, the page's: when a microphone request was last refused (ms
    /// since 1970). Stop leaves it.
    mic_failed_at: f64,
    /// A microphone request not answered yet, whichever node made it.
    mic_asked: Option<Ticket>,
    /// The Audio Players' `playerState` (disposed after `audioNodes`, before the SVF filters) and
    /// `samplerState` (its own hooks, after the audio graph's and before bellows').
    players: player::Players,
}

impl Audio {
    /// `getOrCreateNode(key, factory)`.
    fn node_or(&mut self, net: &mut dyn Net, key: String, make: impl FnOnce(&mut dyn Net) -> String) -> String {
        if let Some(n) = self.nodes.get(&key) {
            return n.clone();
        }
        let n = make(net);
        self.nodes.insert(key, n.clone());
        n
    }

    /// `setParam(node[what], value)`.
    fn set_param(&mut self, net: &mut dyn Net, node: &str, what: &'static str, value: Value) {
        self.knobs.entry(node.to_owned()).or_default().param(net, node, what, value);
    }

    /// A Tone node's properties and params, as the node keeps them.
    fn knobs(&mut self, node: &str) -> &mut Knobs {
        self.knobs.entry(node.to_owned()).or_default()
    }
}

/// What a Tone node's params were last written (`setParam`'s `lastWritten`: written again only
/// when `Object.is` says it changed), and its properties as they stand (set when `!==` them, as the
/// nodes do: `if (reverb.decay !== decay) reverb.decay = decay`).
#[derive(Default)]
pub struct Knobs {
    written: HashMap<&'static str, Value>,
    props: HashMap<&'static str, Value>,
}

impl Knobs {
    /// `setParam(node[what], value)`.
    pub fn param(&mut self, net: &mut dyn Net, node: &str, what: &'static str, value: Value) {
        if self.written.get(what).is_some_and(|w| same_value(w, &value)) {
            return;
        }
        net.audio_set(node, what, &value);
        self.written.insert(what, value);
    }

    /// A property as the node was made with it (unlogged).
    pub fn made(&mut self, what: &'static str, value: Value) {
        self.props.insert(what, value);
    }

    /// `if (node[what] !== value) node[what] = value`.
    pub fn prop(&mut self, net: &mut dyn Net, node: &str, what: &'static str, value: Value) {
        if self.props.get(what).is_some_and(|p| strict_eq(p, &value)) {
            return;
        }
        net.audio_set(node, what, &value);
        self.props.insert(what, value);
    }
}

/// `audio.connect(node)` on something that isn't an audio node.
pub(crate) fn not_a_node(what: &str) -> NodeError {
    NodeError::new(format!("{what}.connect is not a function"))
}

/// `source` into `into` (the node's own graph nodes), when it isn't what they're fed already
/// (`prevInput !== audio`, the input kept under `<id>_input`). What isn't a node never is: it
/// throws once the previous input is let go, and that is let go again each frame, being still the
/// one kept.
fn feed(state: &mut Audio, net: &mut dyn Net, id: &str, source: Option<&str>, into: &[&str]) -> Result<(), NodeError> {
    let key = format!("{id}_input");
    let prev = state.nodes.get(&key).cloned();
    if source.is_none() || prev.as_deref() != source {
        if let Some(prev) = &prev {
            for to in into {
                net.audio_disconnect(prev, Some(to));
            }
        }
        let src = source.ok_or_else(|| not_a_node("audio"))?;
        for to in into {
            net.audio_connect(src, to, 0, 0);
        }
        state.nodes.insert(key, src.to_owned());
    }
    Ok(())
}

/// `levelToDb` (registry/audio/mixer/logic.ts): a linear level in dB, silence at 0.
pub fn level_to_db(level: f64) -> f64 {
    if level <= 0.0001 { f64::NEG_INFINITY } else { 20.0 * latch_value::math::log10(level) }
}

impl Shared for Audio {
    /// `gcAudioState`, `gcBellows`, `gcFx`.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        self.players.settle(net);
        let dead: Vec<String> = self.nodes.keys().filter(|k| !valid(base_id(k))).cloned().collect();
        // An `_input` is the upstream node's: unwired from the dying node, never disposed.
        for key in dead.iter().filter(|k| k.ends_with("_input")) {
            let base = base_id(key);
            if let Some(upstream) = self.nodes.get(key).cloned() {
                for own in [base.to_owned(), format!("{base}_fft"), format!("{base}_meter"), format!("{base}_gain")] {
                    if let Some(own) = self.nodes.get(&own) {
                        net.audio_disconnect(&upstream, Some(own));
                    }
                }
            }
            self.nodes.shift_remove(key);
        }
        for key in &dead {
            if let Some(n) = self.nodes.shift_remove(key) {
                net.audio_dispose(&n);
            }
        }
        self.players.dispose_players(net, valid);
        let gone: Vec<String> = self.svf.keys().filter(|k| !valid(k)).cloned().collect();
        for id in gone {
            if let Some(svf) = self.svf.shift_remove(&id) {
                svf.dispose(net);
            }
        }
        let gone: Vec<String> = self.pitch.keys().filter(|k| !valid(k)).cloned().collect();
        for id in gone {
            if let Some(p) = self.pitch.shift_remove(&id) {
                p.release(net);
            }
        }
        let gone: Vec<String> = self.eq.keys().filter(|k| !valid(k)).cloned().collect();
        for id in gone {
            if let Some(eq) = self.eq.shift_remove(&id) {
                eq.dispose(net);
            }
        }
        let gone: Vec<String> = self.wavetable.keys().filter(|k| !valid(k)).cloned().collect();
        for id in gone {
            if let Some(w) = self.wavetable.shift_remove(&id) {
                w.dispose(net);
            }
        }
        self.players.dispose_samplers(net, valid);
        self.bellows.gc(net, valid);
        self.workstations.gc(&mut self.bellows, net, valid);
        self.singers.gc(&mut self.bellows, net, valid);
        self.granulars.gc(&mut self.bellows, net, valid);
        self.soundfonts.gc(&mut self.bellows, net, valid);
        self.sfzs.gc(&mut self.bellows, net, valid);
    }

    /// `disposeAllAudioNodes`, `disposeAllBellows`, `disposeAllFx`.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        self.players.settle(net);
        for n in self.nodes.values() {
            net.audio_dispose(n);
        }
        self.nodes.clear();
        self.players.dispose_players(net, &|_| false);
        for (_, svf) in self.svf.drain(..) {
            svf.dispose(net);
        }
        for (_, p) in self.pitch.drain(..) {
            p.release(net);
        }
        for (_, eq) in self.eq.drain(..) {
            eq.dispose(net);
        }
        for (_, w) in self.wavetable.drain(..) {
            w.dispose(net);
        }
        self.knobs.clear();
        self.players.dispose_samplers(net, &|_| false);
        self.bellows.dispose_all(net);
        self.workstations.dispose_all(&mut self.bellows, net);
        self.singers.dispose_all(&mut self.bellows, net);
        self.granulars.dispose_all(&mut self.bellows, net);
        self.soundfonts.dispose_all(&mut self.bellows, net);
        self.sfzs.dispose_all(&mut self.bellows, net);
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.bellows.fire_timers(net, now_ms / 1000.0);
    }

    /// Files decoded once the frame is over: Granular's ready for the next frame, an SFZ
    /// instrument's next sample fetched.
    fn after_frame(&mut self, net: &mut dyn Net) {
        self.granulars.pump(net);
        self.sfzs.pump(net);
        self.players.after_frame(&mut self.nodes, net);
    }

    /// The timers due since the last frame, then bellows' clock timer: what it schedules plays
    /// into the Workstations it calls back.
    fn frame_start(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.bellows.fire_timers(net, now_ms / 1000.0);
        for (owner, t) in self.bellows.clock_tick(net) {
            self.workstations.tick(&mut self.bellows, net, &owner, t);
        }
        self.players.frame_start(net, now_ms);
    }
}

/// `audio-output` (registry/audio/audio-output/node.ts): its input into a Gain on the master.
#[derive(Default)]
pub struct AudioOutput;

impl Node for AudioOutput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let volume = ctx.control_or("volume", Value::Num(0.0));
        let mute = ctx.control_or("mute", Value::Bool(false));
        let id = ctx.node_id.to_owned();
        // `audio && 'connect' in audio`, after the gain is made and set: a truthy primitive throws
        // there; an object with a `connect` that isn't a function throws at `audio.connect(gain)`,
        // after the previous input is let go.
        enum Source {
            Absent,
            Node(String),
            NotAFunction,
            NotAnObject(String),
        }
        let source = match &audio {
            v if !v.truthy() => Source::Absent,
            Value::Opaque(_) => audio_node(&audio).map_or(Source::Absent, |n| Source::Node(n.to_owned())),
            Value::Object(o) if o.contains_key("connect") => Source::NotAFunction,
            Value::Object(_) | Value::Array(_) | Value::Bytes(_) => Source::Absent,
            v => Source::NotAnObject(latch_value::number::to_js_string(v)),
        };
        let (audio_state, net, _) = ctx.shared_net::<Audio>();
        if let Some(net) = net {
            let gain = audio_state.node_or(net, format!("{id}_gain"), |net| {
                let g = net.audio_new("Gain", &Value::Num(1.0));
                net.audio_connect(&g, "master", 0, 0);
                g
            });
            // `Tone.dbToGain(volume)`.
            let level = if mute.truthy() { 0.0 } else { js_pow(10.0, to_number(&volume) / 20.0) };
            audio_state.set_param(net, &gain, "gain", Value::Num(level));
            let key = format!("{id}_input");
            let prev = audio_state.nodes.get(&key).cloned();
            match &source {
                Source::Node(src) if prev.as_deref() != Some(src.as_str()) => {
                    if let Some(prev) = prev {
                        net.audio_disconnect(&prev, Some(&gain));
                    }
                    net.audio_connect(src, &gain, 0, 0);
                    audio_state.nodes.insert(key, src.clone());
                }
                Source::NotAFunction => {
                    if let Some(prev) = prev {
                        net.audio_disconnect(&prev, Some(&gain));
                    }
                }
                _ => {}
            }
        }
        match source {
            Source::NotAnObject(shown) => {
                return Err(NodeError::new(format!("Cannot use 'in' operator to search for 'connect' in {shown}")));
            }
            Source::NotAFunction => return Err(NodeError::new("audio.connect is not a function")),
            _ => {}
        }
        Ok(outputs([("_connected", Value::Bool(!matches!(audio, Value::Null)))]))
    }
}

/// `bellows-instrument` (registry/audio/bellows-instrument/node.ts): a voice on the shared
/// kernel, played by trigger or gate.
#[derive(Default)]
pub struct BellowsInstrument;

impl Node for BellowsInstrument {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut cfg = params::resolve_voice_config(&|id| ctx.control(id).clone());
        // Only down the wire: a Bellows Reverb replaces the shared send.
        cfg.send = 0.0;
        run_mono(ctx, cfg)
    }
}

/// `synth`: Synth's knobs to a voice on the shared kernel (`synthVoiceConfig`), played as Bellows
/// Instrument plays its own.
#[derive(Default)]
pub struct Synth;

impl Node for Synth {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let cfg = params::synth_voice_config(&|id| ctx.control(id).clone());
        run_mono(ctx, cfg)
    }
}

/// `clamp01(velRaw > 1 ? velRaw / 127 : velRaw)`: velocity as 0–1 or 0–127. NaN passes through,
/// as `f64::clamp`'s does.
fn velocity(ctx: &Ctx<'_>) -> f64 {
    let raw = ctx.num("velocity", 100.0);
    (if raw > 1.0 { raw / 127.0 } else { raw }).clamp(0.0, 1.0)
}

/// A one-note voice's frame (Bellows Instrument's and Synth's): a trigger's note queued, the
/// gate's note held (and glided to a new one while it stays high).
fn run_mono(ctx: &mut Ctx<'_>, cfg: params::VoiceConfig) -> Result<Outputs, NodeError> {
    let (note, vel) = (ctx.num("note", 60.0), velocity(ctx));
    let (trigger, gate) = (ctx.trig("trigger"), ctx.level("gate"));
    run_voice(ctx, cfg, move |m, net, id| {
        if trigger {
            m.queue_note(net, id, note, vel);
        }
        m.set_mono_gate(net, id, gate, note, vel);
    })
}

/// `readNotes` (poly-voice): a list's finite numbers, rounded into 0–127; anything else no notes.
fn read_notes(v: &Value) -> Vec<f64> {
    let Value::Array(xs) = v else { return Vec::new() };
    xs.iter()
        .filter_map(|x| match x {
            Value::Num(n) if n.is_finite() => Some(js_max(0.0, js_min(127.0, js_round(*n)))),
            _ => None,
        })
        .collect()
}

/// `poly-voice`: a chord on one voice, its config Bellows Instrument's; Trigger plays every note
/// once, Gate holds the chord.
#[derive(Default)]
pub struct PolyVoice;

impl Node for PolyVoice {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut cfg = params::resolve_voice_config(&|id| ctx.control(id).clone());
        cfg.send = 0.0;
        let (notes, vel) = (read_notes(ctx.input("notes")), velocity(ctx));
        let (trigger, gate) = (ctx.trig("trigger"), ctx.level("gate"));
        run_voice(ctx, cfg, move |m, net, id| {
            if trigger {
                for n in &notes {
                    m.queue_note(net, id, *n, vel);
                }
            }
            m.set_poly_gate(net, id, gate, &notes, vel);
        })
    }
}

/// `bellows-speak` (registry/audio/bellows-speak/node.ts): text said by a bellows-voice singer on
/// the shared kernel, sounding only down the wire.
#[derive(Default)]
pub struct BellowsSpeak;

/// Bellows Speak's breaths (`BREATH_OPTIONS`).
fn breath_of(id: &str) -> latch_voice::lyrics::speech::Breath {
    use latch_voice::lyrics::speech::Breath;
    match id {
        "all" => Breath::All,
        "none" => Breath::None,
        _ => Breath::Between,
    }
}

/// `bellows-singer` (registry/audio/bellows-singer/node.ts): lyrics sung on a melody, typed or
/// wired, as written, looped to fit the words or made up for them.
#[derive(Default)]
pub struct BellowsSinger;

/// Bellows Singer's keys (`KEYS`).
const KEYS: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

impl Node for BellowsSinger {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut cfg = singer::resolve_singer_config(&|id| ctx.control(id).clone(), "pop-female");
        cfg.send = 0.0;
        let wired = ctx.output_wired("audio");
        let stop = ctx.trig("stop");
        let line = if ctx.trig("trigger") {
            let lyrics = latch_voice::js::trim(&ctx.str("lyrics", "")).to_owned();
            let raw = match ctx.input("notes") {
                v if v.is_nullish() => ctx.control("notes").clone(),
                v => v.clone(),
            };
            let notes = melody::parse_melody(&raw, ctx.num("noteLength", 1.0), ctx.num("bpm", 100.0));
            let key = ctx.str("improvKey", "C");
            let fit = singer::MelodyFit {
                mode: match ctx.str("melodyMode", "loop").as_str() {
                    "fixed" => singer::FitMode::Fixed,
                    "improvise" => singer::FitMode::Improvise,
                    _ => singer::FitMode::Loop,
                },
                root: (js_round(ctx.num("improvOctave", 4.0)) + 1.0) * 12.0
                    + KEYS.iter().position(|k| *k == key).unwrap_or(0) as f64,
                scale: ctx.str("improvScale", "major"),
                bpm: ctx.num("bpm", 100.0),
                beat: ctx.num("noteLength", 1.0),
            };
            (!lyrics.is_empty() && (!notes.is_empty() || fit.mode == singer::FitMode::Improvise))
                .then_some(singer::VoiceLine::Sing { lyrics, notes, fit })
        } else {
            None
        };
        run_line_voice(ctx, cfg, wired, stop, line)
    }
}

impl Node for BellowsSpeak {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut cfg = singer::resolve_singer_config(&|id| ctx.control(id).clone(), "narrator-female");
        // Sound only down the wire (the shared reverb bus returns into the master).
        cfg.send = 0.0;
        let wired = ctx.output_wired("audio");
        let stop = ctx.trig("stop");
        let line = if ctx.trig("trigger") {
            let text = latch_voice::js::trim(&ctx.str("text", "")).to_owned();
            let pitch = ctx.num("pitch", 0.0);
            (!text.is_empty()).then(|| singer::VoiceLine::Speak {
                text,
                rate: js_min(2.0, js_max(0.5, ctx.num("rate", 1.0))),
                hz: (pitch > 0.0).then(|| js_min(400.0, js_max(40.0, pitch))),
                breath: breath_of(&ctx.str("breath", "between")),
            })
        } else {
            None
        };
        run_line_voice(ctx, cfg, wired, stop, line)
    }
}

/// A line voice's frame (Bellows Speak's, Bellows Singer's): its singer configured, a Stop, the
/// line, then its outputs and its channel routed.
fn run_line_voice(
    ctx: &mut Ctx<'_>,
    cfg: singer::SingerConfig,
    wired: bool,
    stop: bool,
    line: Option<singer::VoiceLine>,
) -> Result<Outputs, NodeError> {
    let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
    let (audio, net, _) = ctx.shared_net::<Audio>();
    let Some(net) = net else { return Ok(voice_outputs(None, Value::Null)) };
    let (m, singers) = (&mut audio.bellows, &mut audio.singers);
    m.fire_timers(net, now);
    singers.configure(m, net, &id, cfg.clone());
    if stop {
        singers.stop_line(m, net, &id, &cfg);
    }
    if let Some(line) = line {
        singers.perform_line(m, net, &id, line);
    }
    let read = singers.read(m, net, &id);
    let out = route_singer(m, singers, net, &id, wired, &read);
    m.land_boot(net);
    singers.land(m, net);
    Ok(voice_outputs(Some(read), audio_value(out)))
}

/// `BEAT_PATTERNS` (bellows-beatbox/node.ts): id, tempo, swing, steps.
const BEAT_PATTERNS: [(&str, f64, f64, &str); 8] = [
    ("boots-and-cats", 96.0, 0.0, "B . t . | Pf . t . | B . t . | Pf . t ."),
    ("four-on-the-floor", 122.0, 0.0, "B . t . | B . tss . | B . t . | B . tss ."),
    ("breakbeat", 94.0, 0.18, "B . t . | Pf . t B | . B t . | Pf . t t"),
    ("rimshot-shuffle", 88.0, 0.4, "B . t K | . t B . | t . K t | . B K t"),
    ("inward-snare", 100.0, 0.0, "B . t . | ^K . t . | B B t . | ^K . t ."),
    ("clicks-and-pops", 90.0, 0.25, "B . ! . | P! . ! . | B ! . ! | P! . ! !"),
    ("hum-bass", 92.0, 0.1, "B m . m:43 | Pf . m:45 . | B m:40 . m | Pf . t kch"),
    ("psh-groove", 98.0, 0.12, "B . ch . | Psh . ch B | . B ch . | Psh . ch tss"),
];

/// `bellows-beatbox` (registry/audio/bellows-beatbox/node.ts): a beat pattern beatboxed by a
/// bellows-voice singer, once a Play or on a loop.
#[derive(Default)]
pub struct BellowsBeatbox;

impl Node for BellowsBeatbox {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let mut cfg = singer::resolve_singer_config(&|id| ctx.control(id).clone(), "beatboxer");
        cfg.dictionary = false;
        cfg.send = 0.0;
        let preset_id = ctx.str("preset", "boots-and-cats");
        let preset = BEAT_PATTERNS.iter().find(|p| p.0 == preset_id);
        let pattern = match ctx.input("pattern") {
            Value::Str(s) if !latch_voice::js::trim(s).is_empty() => latch_voice::js::trim(s).to_owned(),
            _ => match (preset, ctx.control("pattern")) {
                (Some(p), _) => p.3.to_owned(),
                (None, Value::Str(s)) => latch_voice::js::trim(s).to_owned(),
                _ => String::new(),
            },
        };
        let (bpm_set, swing_set) = (ctx.num("bpm", 0.0), ctx.num("swing", -1.0));
        let line = singer::VoiceLine::Beat {
            bpm: if bpm_set > 0.0 { js_min(220.0, js_max(30.0, bpm_set)) } else { preset.map_or(96.0, |p| p.1) },
            swing: if swing_set >= 0.0 { js_min(0.75, swing_set) } else { preset.map_or(0.0, |p| p.2) },
            repeat: js_max(1.0, js_min(16.0, js_round(ctx.num("repeat", 1.0)))),
            vel: js_max(0.0, js_min(1.0, ctx.num("vel", 0.8))),
            pattern: pattern.clone(),
        };
        let (stop, trigger, looping) = (ctx.trig("stop"), ctx.trig("trigger"), ctx.bool("loop", false));
        let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(beat_outputs(None, Value::Null)) };
        let (m, singers) = (&mut audio.bellows, &mut audio.singers);
        m.fire_timers(net, now);
        singers.configure(m, net, &id, cfg.clone());
        if stop {
            singers.stop_line(m, net, &id, &cfg);
        }
        let read = singers.read(m, net, &id);
        if !pattern.is_empty() && (trigger || (read.done && looping)) {
            singers.perform_line(m, net, &id, line);
        }
        let out = route_singer(m, singers, net, &id, wired, &read);
        m.land_boot(net);
        singers.land(m, net);
        Ok(beat_outputs(Some(read), audio_value(out)))
    }
}

/// Bellows Beatbox's outputs: a voice's, without the IPA.
fn beat_outputs(read: Option<singer::SingerReadout>, audio: Value) -> Outputs {
    let mut out = voice_outputs(read, audio);
    out.shift_remove("ipa");
    out
}

/// `bellows-vocal-keys` (registry/audio/bellows-vocal-keys/node.ts): a bellows-voice singer
/// played like an instrument, a syllable of the lyrics (or a vowel) a key.
pub struct BellowsVocalKeys {
    index: f64,
    lyrics_key: String,
    prev_gate: bool,
    prev_note: f64,
    one_shot_until: f64,
    last_syllable: String,
}

impl Default for BellowsVocalKeys {
    fn default() -> Self {
        BellowsVocalKeys {
            index: 0.0,
            lyrics_key: String::new(),
            prev_gate: false,
            prev_note: -1.0,
            one_shot_until: 0.0,
            last_syllable: String::new(),
        }
    }
}

/// Vocal Keys' `nextPhones()`: the vowel, or the lyrics' next syllable (from the first again on
/// a loop); none while the voice loads or past the end.
struct NextPhones<'a> {
    vowel: Option<&'a str>,
    syllables: Option<&'a [singer::VocalPhones]>,
    looping: bool,
}

impl BellowsVocalKeys {
    fn next(
        &mut self,
        p: &NextPhones<'_>,
        singers: &mut singer::Singers,
        m: &bellows::Manager,
        id: &str,
    ) -> Option<singer::VocalPhones> {
        if let Some(v) = p.vowel {
            return singers.vocal_vowel(m, id, v);
        }
        let syl = p.syllables.filter(|s| !s.is_empty())?;
        if self.index >= syl.len() as f64 {
            if !p.looping {
                return None;
            }
            self.index = 0.0;
        }
        let out = syl[self.index as usize].clone();
        self.index += 1.0;
        Some(out)
    }

    fn down(
        &mut self,
        p: &NextPhones<'_>,
        singers: &mut singer::Singers,
        m: &mut bellows::Manager,
        net: &mut dyn Net,
        id: &str,
        key: (f64, f64, bool),
    ) {
        if let Some(ph) = self.next(p, singers, m, id) {
            singers.key_down(m, net, id, &ph, key.0, key.1, key.2);
            self.last_syllable = ph.text;
        }
    }
}

impl Node for BellowsVocalKeys {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let mut cfg = singer::resolve_singer_config(&|id| ctx.control(id).clone(), "pop-female");
        cfg.send = 0.0;
        let vowel_mode = ctx.str("mode", "lyrics") == "vowel";
        let lyrics = latch_voice::js::trim(&ctx.str("lyrics", "")).to_owned();
        let legato = ctx.bool("legato", false);
        let note = js_max(0.0, js_min(127.0, js_round(ctx.num("note", 60.0))));
        let vel_raw = ctx.num("velocity", 100.0);
        let vel = (if vel_raw > 1.0 { vel_raw / 127.0 } else { vel_raw }).clamp(0.0, 1.0);
        let (reset, trigger, gate) = (ctx.trig("reset"), ctx.trig("trigger"), ctx.level("gate"));
        let (looping, vowel, length) = (ctx.bool("loop", true), ctx.str("vowel", "ɑ"), ctx.num("length", 0.4));
        let now_ms = ctx.performance_now();
        let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(key_outputs(None, false, &self.last_syllable, self.index, Value::Null)) };
        let (m, singers) = (&mut audio.bellows, &mut audio.singers);
        m.fire_timers(net, now);
        singers.configure(m, net, &id, cfg);
        let syllables = if !vowel_mode && !lyrics.is_empty() { singers.vocal_syllables(m, &id, &lyrics) } else { None };
        if !vowel_mode && lyrics != self.lyrics_key {
            self.lyrics_key.clone_from(&lyrics);
            self.index = 0.0;
        }
        if reset {
            self.index = 0.0;
        }
        let p = NextPhones { vowel: vowel_mode.then_some(vowel.as_str()), syllables: syllables.as_deref(), looping };
        if gate && !self.prev_gate {
            self.down(&p, singers, m, net, &id, (note, vel, false));
            self.prev_note = note;
        } else if gate && note != self.prev_note {
            if legato && vowel_mode {
                singers.key_bend(m, net, &id, note);
            } else {
                self.down(&p, singers, m, net, &id, (note, vel, legato));
            }
            self.prev_note = note;
        } else if !gate && self.prev_gate {
            singers.key_up(m, net, &id);
        }
        self.prev_gate = gate;
        if trigger && let Some(ph) = self.next(&p, singers, m, &id) {
            singers.key_down(m, net, &id, &ph, note, vel, false);
            self.last_syllable = ph.text;
            self.one_shot_until = now_ms + js_max(0.05, js_min(4.0, length)) * 1000.0;
        }
        if self.one_shot_until != 0.0 && now_ms >= self.one_shot_until {
            self.one_shot_until = 0.0;
            if !gate {
                singers.key_up(m, net, &id);
            }
        }
        let read = singers.read(m, net, &id);
        let held = singers.held(&id);
        let out = route_singer(m, singers, net, &id, wired, &read);
        m.land_boot(net);
        singers.land(m, net);
        Ok(key_outputs(Some(read), held, &self.last_syllable, self.index, audio_value(out)))
    }
}

/// Vocal Keys' outputs: the mouth's, the IPA, whether a key is held, the syllable and its number.
fn key_outputs(read: Option<singer::SingerReadout>, held: bool, syllable: &str, index: f64, audio: Value) -> Outputs {
    let mut out = voice_outputs(read, Value::Null);
    for k in ["busy", "done", "sounding", "audio"] {
        out.shift_remove(k);
    }
    out.insert("held".to_owned(), Value::Bool(held));
    out.insert("syllable".to_owned(), Value::from(syllable));
    out.insert("syllableIndex".to_owned(), Value::Num(index));
    out.insert("audio".to_owned(), audio);
    out
}

/// `writeVoiceOutputs(out, readSinger(id))`, then the audio: the mouth's outputs at rest until its
/// probe has heard it.
fn voice_outputs(read: Option<singer::SingerReadout>, audio: Value) -> Outputs {
    let read = read.unwrap_or_default();
    let level = |name: &str, full: f64| Value::Num(read.frame.map_or(0.0, |f| f.level(name, full)));
    let position = |name: &str| Value::Num(read.frame.map_or(0.0, |f| f.position(name)));
    outputs([
        ("jaw", level("jaw", 2.6)),
        ("mouthOpen", level("lipAperture", 2.0)),
        ("lipRound", level("lipProtrusion", 1.4)),
        ("lipWidth", level("lipWidth", 1.0)),
        ("nasal", level("velum", 1.2)),
        ("voicing", level("glottal", 1.0)),
        ("tongueX", position("tongueBodyX")),
        ("tongueY", position("tongueBodyY")),
        ("phoneme", Value::Str(read.frame.map_or_else(String::new, |f| f.phoneme()))),
        ("sounding", Value::Bool(read.busy && read.frame.is_some_and(|f| f.sounding()))),
        ("ipa", Value::Str(read.ipa)),
        ("busy", Value::Bool(read.busy)),
        ("done", Value::Num(if read.done { 1.0 } else { 0.0 })),
        ("audio", audio),
    ])
}

/// `routeSinger`: the voice's channel down the wire or to the silent output, with its mouth.
fn route_singer(
    m: &mut bellows::Manager,
    singers: &singer::Singers,
    net: &mut dyn Net,
    id: &str,
    wired: bool,
    read: &singer::SingerReadout,
) -> Option<String> {
    let out = m.route_channel(net, id, singers.channel(id), wired);
    if let (Some(out), Some(frame)) = (&out, read.frame) {
        net.voice_mouth(out, &frame.to_value());
    }
    out
}

/// A voice node's frame: its config pushed, its notes played (`play`), and its channel routed
/// down the wire or to the silent output.
fn run_voice(
    ctx: &mut Ctx<'_>,
    cfg: params::VoiceConfig,
    play: impl FnOnce(&mut bellows::Manager, &mut dyn Net, &str),
) -> Result<Outputs, NodeError> {
    let wired = ctx.output_wired("audio");
    let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
    let (audio, net, _) = ctx.shared_net::<Audio>();
    let Some(net) = net else { return Ok(outputs([("audio", Value::Null)])) };
    let m = &mut audio.bellows;
    m.fire_timers(net, now);
    m.configure_voice(net, &id, cfg);
    play(m, net, &id);
    let ch = m.voice_channel(&id);
    let out = m.route_channel(net, &id, ch, wired);
    m.land_boot(net);
    Ok(outputs([("audio", audio_value(out))]))
}

/// A bellows effect node's run (registry/audio/bellows-fx/makeFxNode.ts): its input through one
/// of `effects` on a direct input channel of the shared kernel.
fn run_fx_node(ctx: &mut Ctx<'_>, effects: &[&str]) -> Result<Outputs, NodeError> {
    // A wired input before the control of the same id.
    let read = |id: &str| match ctx.input(id) {
        v if v.is_nullish() => ctx.control(id).clone(),
        v => v.clone(),
    };
    let cfg = params::resolve_fx_config(effects, &read);
    let source = audio_node(ctx.input("audio")).map(str::to_owned);
    let wired = ctx.output_wired("audio");
    let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
    let (audio, net, _) = ctx.shared_net::<Audio>();
    let Some(net) = net else { return Ok(outputs([("audio", Value::Null)])) };
    let m = &mut audio.bellows;
    m.fire_timers(net, now);
    let out = m.run_fx(net, &id, &cfg, source.as_deref(), wired);
    m.land_boot(net);
    Ok(outputs([("audio", audio_value(out))]))
}

/// The effect nodes (`makeFxNode({ effects })`): one each, by the effects it offers.
macro_rules! fx_nodes {
    ($($name:ident: [$($e:literal),+];)+) => {
        $(
            #[derive(Default)]
            pub struct $name;

            impl Node for $name {
                fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
                    run_fx_node(ctx, &[$($e),+])
                }
            }
        )+
    };
}

fx_nodes! {
    BellowsDelay: ["delay", "tapeDelay", "multitap"];
    BellowsDynamics: ["compressor", "limiter", "gate", "transient"];
    BellowsEq: ["eq"];
    BellowsFilter: ["filter"];
    BellowsModulation: ["chorus", "flanger", "phaser", "tremolo", "autopan", "ringmod", "freqshift"];
    BellowsReverb: ["fdn", "plate"];
    BellowsSaturator: ["saturator"];
    BellowsSpectral: ["pitchshift", "freeze", "blur", "robot", "whisper", "denoise"];
}

/// Each works numbers out with `Math.pow` (a note's frequency, a level's gain, an exponential
/// parameter's value), which V8 takes from the platform's libm: Linux's and macOS's differ by an
/// ulp on some (note 63's 311.12698372208087 Hz is ...809 on Linux), and `js_pow` is musl's. So
/// what they send the kernel is compared within a few ulps, as their outputs would be.
///
/// The voices sing a phrase's pitches as bends from its first, `12 * log2(hz / openHz)`, each
/// frequency from `Math.pow`: a frequency an ulp apart on Linux moves a bend of under a semitone by
/// tens of ulps (Beatbox's hum of -0.7891140576904584 is ...624 there). So their bends are compared
/// within a relative 1e-12 instead.
const VOICE: Parity = Parity::Relative(1e-12);
const OWN: &[Ported] = &[
    Ported::new::<AudioOutput>("audio-output").no_outputs("it plays through the master").parity(Parity::Ulps(4)),
    Ported::new::<BellowsInstrument>("bellows-instrument").parity(Parity::Ulps(4)),
    Ported::new::<Synth>("synth").parity(Parity::Ulps(4)),
    Ported::new::<PolyVoice>("poly-voice").parity(Parity::Ulps(4)),
    Ported::new::<BellowsSpeak>("bellows-speak").parity(VOICE),
    Ported::new::<BellowsSinger>("bellows-singer").parity(VOICE),
    Ported::new::<BellowsBeatbox>("bellows-beatbox").parity(VOICE),
    Ported::new::<BellowsVocalKeys>("bellows-vocal-keys").parity(VOICE),
    Ported::new::<BellowsDelay>("bellows-delay").parity(Parity::Ulps(4)),
    Ported::new::<BellowsDynamics>("bellows-dynamics").parity(Parity::Ulps(4)),
    Ported::new::<BellowsEq>("bellows-eq").parity(Parity::Ulps(4)),
    Ported::new::<BellowsFilter>("bellows-filter").parity(Parity::Ulps(4)),
    Ported::new::<BellowsModulation>("bellows-modulation").parity(Parity::Ulps(4)),
    Ported::new::<BellowsReverb>("bellows-reverb").parity(Parity::Ulps(4)),
    Ported::new::<BellowsSaturator>("bellows-saturator").parity(Parity::Ulps(4)),
    Ported::new::<BellowsSpectral>("bellows-spectral").parity(Parity::Ulps(4)),
];

/// The category's nodes: these, the analysis nodes', Audio Input's, the Tone nodes', the insert
/// effects', Note Pattern's and Bellows Tuning's.
pub const NODES: &[&[Ported]] = &[
    OWN,
    player::NODES,
    granular::NODES,
    soundfont::NODES,
    sfz::NODES,
    analyzer::NODES,
    input::NODES,
    tone::NODES,
    effects::NODES,
    pattern::NODES,
    tuning::NODES,
    pitch::NODES,
    tap::NODES,
    looper::NODES,
    audio_code::NODES,
    duck::NODES,
    to_midi::NODES,
    stems::NODES,
    workstation::NODES,
    mouth::NODES,
];
