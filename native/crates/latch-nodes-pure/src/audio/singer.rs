//! The voice nodes' singers on the shared bellows kernel: LATCH's
//! registry/audio/bellows-singer/singerManager.ts over bellows-voice's `Singer` (singer.ts) and
//! its `articulatorProbe` (probe/probe.ts), kept to the order of every kernel message and graph
//! call. The text layer (lines to syllables, plans and sung events) is latch-voice's, and the
//! vocal engine latch-audio's.
//!
//! The app loads bellows-voice's plugin, and the pronouncing dictionary, through promises that
//! land after the frame; here they land as the node that asked returns, after the kernel's boot
//! ([`Singers::land`]). The probe is made and stopped as the app makes it, but what it hears isn't
//! read (the recorder's probe is posted no frames either), so a mouth output reads 0.

use super::bellows::Manager;
use indexmap::IndexMap;
use latch_core::net::Net;
use latch_value::{Map, Value};
use latch_voice::cmudict::cmudict;
use latch_voice::data::{SHAPE_PRESETS, VOICE_PRESETS, VOICE_SETTINGS};
use latch_voice::data_types::get;
use latch_voice::lyrics::accents::resolve_accent;
use latch_voice::lyrics::pronounce::to_ipa;
use latch_voice::lyrics::read::LyricOptions;
use latch_voice::lyrics::sing::{PlanSungOptions, plan_sung};
use latch_voice::lyrics::speech::Breath;
use latch_voice::lyrics::types::{SungNote, SungPlan, Syllable};
use latch_voice::speech_line::{SPOKEN_CONSONANT_SCALE, SpeechLineOptions, speech_line};
use latch_voice::sung_events::{KernelEvent, SungEventOptions, SungWindow, sung_events};
use latch_voice::vocal_lead::{VOCAL_PLAN_LEAD, vocal_glide_lead};
use std::collections::BTreeSet;

/// `PROBE_RATE`: one frame per display frame.
const PROBE_RATE: f64 = 60.0;
/// `PROBE_SLOTS`: probes per context.
const PROBE_SLOTS: u32 = 8;
/// `ARTICULATOR_PROBE_VERSION`.
const PROBE_VERSION: f64 = 1.0;
/// `PROBE_PROCESSOR`.
const PROBE_PROCESSOR: &str = "bellows-voice-probe";
/// `STOP_RELEASE_SECONDS`: a stopped line's channel is cut almost at once.
const STOP_RELEASE_SECONDS: f64 = 0.05;
/// `RETIRE_RELEASE_SECONDS`: a retired singer (a voice swap, its node deleted) rings out first.
const RETIRE_RELEASE_SECONDS: f64 = 0.4;
/// `EventKind.Param`.
const PARAM: f64 = 2.0;

fn num(n: impl Into<f64>) -> Value {
    Value::Num(n.into())
}

fn obj<const N: usize>(pairs: [(&str, Value); N]) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert(k.to_owned(), v);
    }
    Value::object(m)
}

fn kernel_event(e: &KernelEvent) -> Value {
    obj([
        ("time", num(e.time)),
        ("kind", num(e.kind)),
        ("target", num(e.target)),
        ("a", num(e.a)),
        ("b", num(e.b)),
        ("c", num(e.c)),
    ])
}

/// `SingerConfig`.
#[derive(Clone, Debug, PartialEq)]
pub struct SingerConfig {
    /// A starter voice's id (`VOICE_PRESETS`).
    pub voice: String,
    pub accent: String,
    /// A mouth posture's id (`SHAPE_PRESETS`).
    pub shape: String,
    pub gain: f64,
    pub pan: f64,
    pub send: f64,
    pub mouth: bool,
    pub dictionary: bool,
}

/// `VOICE_PRESET_OPTIONS`, `ACCENTS` and `SHAPE_OPTIONS` (voiceData.ts): what a control may name.
const VOICES: &[&str] = &[
    "narrator-male",
    "narrator-female",
    "child",
    "bass",
    "baritone",
    "tenor",
    "contralto",
    "mezzo",
    "soprano",
    "pop-female",
    "pop-male",
    "rock",
    "elder",
    "beatboxer",
];
const ACCENTS: &[&str] = &[
    "general-american",
    "canadian",
    "californian",
    "new-york",
    "boston",
    "inland-north",
    "southern-us",
    "received-pronunciation",
    "southern-british",
    "london",
    "west-country",
    "brummie",
    "scouse",
    "northern-english",
    "geordie",
    "scottish",
    "welsh",
    "irish",
    "northern-irish",
    "australian",
    "new-zealand",
    "south-african",
    "nigerian",
    "ghanaian",
    "kenyan",
    "jamaican",
    "trinidadian",
    "indian",
    "singaporean",
    "filipino",
    "russian",
];
const SHAPES: &[&str] = &["neutral", "smile", "pout", "operatic", "belt", "nasal", "muffled", "tense", "giant", "tiny"];

fn safe(v: &Value, ids: &[&str], fallback: &str) -> String {
    match v {
        Value::Str(s) if ids.contains(&s.as_str()) => s.clone(),
        _ => fallback.to_owned(),
    }
}

/// `num(v, fallback)` of voiceNodeShared.ts: a finite number, or `fallback`.
fn finite_or(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Num(n) if n.is_finite() => *n,
        _ => fallback,
    }
}

/// `resolveSingerConfig(controls, defaultVoice)`.
pub fn resolve_singer_config(control: &dyn Fn(&str) -> Value, default_voice: &str) -> SingerConfig {
    SingerConfig {
        voice: safe(&control("voice"), VOICES, default_voice),
        accent: safe(&control("accent"), ACCENTS, "general-american"),
        shape: safe(&control("shape"), SHAPES, "neutral"),
        gain: finite_or(&control("gain"), 0.8).max(0.0),
        pan: finite_or(&control("pan"), 0.0).clamp(-1.0, 1.0),
        send: finite_or(&control("sendLevel"), 0.0).clamp(0.0, 1.0),
        mouth: !matches!(control("mouth"), Value::Bool(false)),
        dictionary: !matches!(control("dictionary"), Value::Bool(false)),
    }
}

/// `VoiceLine` (a spoken one; sung lines and beats come with their nodes).
#[derive(Clone, Debug)]
pub enum VoiceLine {
    Speak { text: String, rate: f64, hz: Option<f64>, breath: Breath },
}

/// bellows-voice's `Singer`: its channel, and its state on that channel's instance
/// (`contextState('bellows-voice:' + channel)`, which only it reads).
struct Singer {
    channel: u32,
    /// `accent`.
    accent: String,
    /// `dictionary`: the page's (`cmudict()`) or none.
    dictionary: bool,
    speech_hz: f64,
    rest_phoneme: Option<f64>,
    rest_bend: Option<f64>,
    glide: Option<f64>,
    overshoot: Option<f64>,
    preparation: Option<f64>,
    windows: Vec<SungWindow>,
}

/// A singer's articulator probe: its node on the graph, the analyser feeding it, its slot.
struct Probe {
    node: String,
    analyser: String,
    slot: u32,
}

/// `SingerRec`.
struct Rec {
    singer: Option<Singer>,
    probe: Option<Probe>,
    /// The kernel generation the singer is on (-1 for none).
    generation: Option<u32>,
    voice: String,
    shape: String,
    mix: Option<(f64, f64, f64)>,
    mouth: bool,
    want_dict: bool,
    loading: bool,
    error: Option<String>,
    probe_error: Option<String>,
    failed_build: Option<String>,
    pending_cfg: Option<SingerConfig>,
    pending_line: Option<VoiceLine>,
    line_end: f64,
    was_busy: bool,
    ipa: String,
}

/// `dict`, `dictLoading`: the pronouncing dictionary's import (it never fails here).
#[derive(Clone, Copy, Default, PartialEq)]
enum Dict {
    #[default]
    Unloaded,
    Loading,
    Loaded,
}

/// `SingerReadout` (no frame: the probe's aren't read).
pub struct SingerReadout {
    pub busy: bool,
    pub done: bool,
    pub ipa: String,
}

/// singerManager.ts's module state.
#[derive(Default)]
pub struct Singers {
    recs: IndexMap<String, Rec>,
    /// `handle`: the kernel generation the voice plugin was loaded on.
    handle: Option<u32>,
    dict: Dict,
    /// The probe slots in use (`used`, per context).
    slots: BTreeSet<u32>,
}

impl Singers {
    fn count(&self, m: &mut Manager) {
        m.set_voice_clients(self.recs.len());
    }

    /// `currentHandle()`: the plugin, if it was loaded on the kernel up now.
    fn current_handle(&mut self, m: &Manager) -> Option<u32> {
        if self.handle.is_some() && self.handle == Some(m.kernel_generation()) {
            return self.handle;
        }
        self.handle = None;
        None
    }

    fn waiting_for_dict(&self, rec: &Rec) -> bool {
        rec.want_dict && self.dict != Dict::Loaded
    }

    /// `ensureDictionary()`: its import, landing with the frame's loads.
    fn ensure_dictionary(&mut self) {
        if self.dict == Dict::Unloaded {
            self.dict = Dict::Loading;
        }
    }

    // ── bellows-voice's Singer ──────────────────────────────────────────────

    /// `Singer.param(name, value)`, untimed: interned, heard by the singer's own listener
    /// (`restOn`), then set. With the kernel gone (Stop disposes it before the singers) the old
    /// instance knew the name already.
    fn param(m: &mut Manager, net: &mut dyn Net, s: &mut Singer, name: &str, value: f64) {
        if !m.has_kernel() {
            net.kernel_post(&obj([
                ("type", Value::from("channelParam")),
                ("id", num(s.channel)),
                ("name", Value::from(name)),
                ("value", num(value)),
            ]));
            return;
        }
        m.intern(net, name);
        Self::rest_on(m, net, s, name, value);
        m.channel_param(net, s.channel, name, value);
    }

    /// `restOn(name, value)`: the singer's resting phoneme and bend (and glide), and a fix at the
    /// end of each sung window that resets to them.
    fn rest_on(m: &mut Manager, net: &mut dyn Net, s: &mut Singer, name: &str, value: f64) {
        if !value.is_finite() {
            return;
        }
        match name {
            "glide" => s.glide = Some(value),
            "overshoot" => s.overshoot = Some(value),
            "preparation" => s.preparation = Some(value),
            "phoneme" | "bend" => {
                if name == "phoneme" {
                    s.rest_phoneme = Some(value);
                } else {
                    s.rest_bend = Some(value);
                }
                let now = net.audio_time();
                let idx = m.intern(net, name);
                let mut fixes = Vec::new();
                for w in &s.windows {
                    if !w.resets || w.end < now || s.windows.iter().any(|o| o.start == w.end) {
                        continue;
                    }
                    fixes.push(kernel_event(&KernelEvent {
                        time: w.end,
                        kind: PARAM,
                        target: f64::from(s.channel),
                        a: f64::from(idx),
                        b: value,
                        c: 0.0,
                    }));
                }
                Manager::post_kernel_events(net, fixes);
            }
            _ => {}
        }
    }

    /// `new Singer(b, voice, { accent })`: a starter voice's channel.
    fn new_singer(m: &mut Manager, net: &mut dyn Net, voice: &str, accent: &str) -> Singer {
        let preset = VOICE_PRESETS.iter().find(|p| p.id == voice).expect("a starter voice");
        let params: Map = preset.params.iter().map(|(k, v)| ((*k).to_owned(), num(*v))).collect();
        let channel = m.new_voice(net, "vocal", params);
        let own = |k: &str| get(preset.params, k).filter(|v| v.is_finite());
        Singer {
            channel,
            accent: accent.to_owned(),
            dictionary: false,
            speech_hz: preset.speech_hz,
            rest_phoneme: own("phoneme"),
            rest_bend: own("bend"),
            glide: own("glide"),
            overshoot: own("overshoot"),
            preparation: own("preparation"),
            windows: Vec::new(),
        }
    }

    /// `Singer.shape(id)`: every mouth setting, the posture's or its neutral; nothing for a posture
    /// it doesn't know (it throws, and the manager lets it).
    fn shape(m: &mut Manager, net: &mut dyn Net, s: &mut Singer, id: &str) {
        let Some(p) = SHAPE_PRESETS.iter().find(|p| p.id == id) else { return };
        for setting in VOICE_SETTINGS {
            let v = get(p.values, setting.param).filter(|v| v.is_finite()).unwrap_or(setting.neutral.unwrap_or(0.0));
            Self::param(m, net, s, setting.param, v);
        }
    }

    /// `Singer.speak(text, { accent, rate, hz, breath })`: the line's phrases' latest end.
    fn speak(
        m: &mut Manager,
        net: &mut dyn Net,
        s: &mut Singer,
        text: &str,
        rate: f64,
        hz: Option<f64>,
        breath: Breath,
    ) -> Result<f64, String> {
        let line = speech_line(
            text,
            SpeechLineOptions {
                dictionary: s.dictionary.then(cmudict),
                accent: resolve_accent(Some(s.accent.as_str()))?,
                hz: hz.unwrap_or(s.speech_hz),
                rate: Some(rate),
                allophones: None,
                breath,
                numbers: None,
            },
        )?;
        let plan = Self::post(m, net, s, &line.syllables, &line.notes, SPOKEN_CONSONANT_SCALE);
        Ok(plan.phrases.iter().fold(0.0, |end, p| if p.end > end { p.end } else { end }))
    }

    /// `layNotes(notes, at)` for notes in seconds: end to end, a rest taking its time.
    fn lay_notes(notes: &[(Option<f64>, f64)], at: f64) -> Vec<SungNote> {
        let mut t = at;
        let mut out = Vec::new();
        for &(hz, d) in notes {
            let dur = if d.is_finite() && d > 0.0 { d } else { 0.0 };
            if let Some(hz) = hz {
                out.push(SungNote { time: t, dur, hz, vel: None });
            }
            t += dur;
        }
        out
    }

    /// `Singer.post(syllables, notes, {}, { consonantScale })`, live: planned from now (again
    /// from its lead-in, if it has one), around the singer's sung windows still to come.
    fn post(
        m: &mut Manager,
        net: &mut dyn Net,
        s: &mut Singer,
        syllables: &[Syllable],
        notes: &[(Option<f64>, f64)],
        consonant_scale: f64,
    ) -> SungPlan {
        let now = net.audio_time();
        s.windows.retain(|w| w.end >= now);
        let plan1 = |m: &mut Manager, net: &mut dyn Net, at: f64| {
            let plan = plan_sung(
                &Self::lay_notes(notes, at),
                syllables,
                PlanSungOptions { consonant_scale: Some(consonant_scale) },
            );
            let phoneme_param = m.intern(net, "phoneme");
            let bend_param = m.intern(net, "bend");
            let next_phoneme_param = m.intern(net, "nextPhoneme");
            let next_in_param = m.intern(net, "nextIn");
            let posted = sung_events(
                &plan,
                &SungEventOptions {
                    channel: f64::from(s.channel),
                    phoneme_param: f64::from(phoneme_param),
                    bend_param: f64::from(bend_param),
                    next_phoneme_param: Some(f64::from(next_phoneme_param)),
                    next_in_param: Some(f64::from(next_in_param)),
                    plan_lead: Some(VOCAL_PLAN_LEAD),
                    bend_lead: Some(vocal_glide_lead(s.glide, s.overshoot, s.preparation)),
                    first_note_id: Some(m.reserve_note_ids(0.0)),
                    rest_phoneme: s.rest_phoneme,
                    rest_bend: s.rest_bend,
                    busy: s.windows.clone(),
                    not_before: Some(now),
                },
            );
            (plan, posted)
        };
        let (mut plan, mut posted) = plan1(m, net, now + 0.005);
        if posted.lead_in > 0.0 {
            (plan, posted) = plan1(m, net, now + 0.005 + posted.lead_in);
        }
        m.reserve_note_ids(plan.phrases.len() as f64);
        Manager::post_kernel_events(net, posted.events.iter().map(kernel_event).collect());
        s.windows.extend(posted.windows);
        latch_value::sort::sort_by(&mut s.windows, |a, c| a.start - c.start);
        plan
    }

    // ── singerManager.ts ────────────────────────────────────────────────────

    /// `stopProbe(rec)`.
    fn stop_probe(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let rec = &mut self.recs[id];
        if let Some(p) = rec.probe.take() {
            // `probe.stop()`.
            net.audio_post(&p.node, &Value::from("stop"));
            net.audio_disconnect(&p.analyser, Some(&p.node));
            net.audio_disconnect(&p.node, None);
            if let Some(s) = rec.singer.as_mut() {
                Self::param(m, net, s, "probe", 0.0);
            }
            self.slots.remove(&p.slot);
            for other in self.recs.values_mut() {
                other.probe_error = None;
            }
        }
    }

    /// `retire(rec, releaseSeconds)`.
    fn retire(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, release: f64) {
        self.stop_probe(m, net, id);
        let rec = &mut self.recs[id];
        if let Some(s) = rec.singer.take() {
            m.free_channel(net, s.channel, release);
        }
        rec.mix = None;
        rec.line_end = 0.0;
        rec.was_busy = false;
    }

    /// `startProbe(rec, h)`.
    fn start_probe(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let rec = &self.recs[id];
        if rec.singer.is_none() || rec.probe.is_some() || !rec.mouth || rec.probe_error.is_some() {
            return;
        }
        let Some(slot) = (1..=PROBE_SLOTS).find(|s| !self.slots.contains(s)) else {
            self.recs[id].probe_error = Some(format!(
                "bellows-voice: {PROBE_SLOTS} probes are running on this context already; stop one first"
            ));
            return;
        };
        let node = net.audio_new(
            "worklet",
            &obj([
                ("processor", Value::from(PROBE_PROCESSOR)),
                ("version", num(PROBE_VERSION)),
                ("slot", num(slot)),
                ("rate", num(PROBE_RATE)),
            ]),
        );
        self.slots.insert(slot);
        let analyser = m.analyser().expect("the plugin's kernel").to_owned();
        net.audio_connect(&analyser, &node, 0, 0);
        net.audio_connect(&node, "destination", 0, 0);
        let rec = &mut self.recs[id];
        Self::param(m, net, rec.singer.as_mut().expect("checked"), "probe", f64::from(slot));
        rec.probe = Some(Probe { node, analyser, slot });
        rec.probe_error = None;
    }

    /// `build(rec, h, cfg)`.
    fn build(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: &SingerConfig) {
        let generation = m.kernel_generation();
        let rec = &mut self.recs[id];
        let key = format!("{generation}|{}|{}", cfg.voice, cfg.accent);
        if rec.error.is_some() && rec.failed_build.as_deref() == Some(key.as_str()) {
            return;
        }
        rec.singer = Some(Self::new_singer(m, net, &cfg.voice, &cfg.accent));
        rec.failed_build = None;
        if rec.voice != cfg.voice {
            rec.probe_error = None;
        }
        rec.generation = Some(generation);
        rec.voice.clone_from(&cfg.voice);
        rec.shape.clear();
        rec.mix = None;
        rec.error = None;
    }

    /// `applyConfig(rec, h, cfg)`.
    fn apply_config(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: &SingerConfig) {
        let generation = m.kernel_generation();
        let rec = &self.recs[id];
        if rec.singer.is_some() && (rec.generation != Some(generation) || rec.voice != cfg.voice) {
            self.retire(m, net, id, RETIRE_RELEASE_SECONDS);
        }
        if self.recs[id].singer.is_none() {
            self.build(m, net, id, cfg);
        }
        if self.recs[id].singer.is_none() {
            return;
        }
        if cfg.dictionary {
            self.ensure_dictionary();
        }
        let loaded = self.dict == Dict::Loaded;
        let rec = &mut self.recs[id];
        let s = rec.singer.as_mut().expect("built");
        s.accent.clone_from(&cfg.accent);
        rec.want_dict = cfg.dictionary;
        s.dictionary = cfg.dictionary && loaded;
        if rec.shape != cfg.shape {
            Self::shape(m, net, s, &cfg.shape);
            rec.shape.clone_from(&cfg.shape);
        }
        let mix = rec.mix;
        if mix.is_none_or(|(g, _, _)| g != cfg.gain) {
            Manager::channel_gain(net, s.channel, cfg.gain);
        }
        if mix.is_none_or(|(_, p, _)| p != cfg.pan) {
            Manager::channel_pan(net, s.channel, cfg.pan);
        }
        if mix.is_none_or(|(_, _, l)| l != cfg.send)
            && (cfg.send > 0.0 || mix.is_some())
            && let Some(bus) = m.reverb_bus(net)
        {
            Manager::channel_send(net, s.channel, bus, cfg.send);
        }
        rec.mix = Some((cfg.gain, cfg.pan, cfg.send));
        if rec.mouth != cfg.mouth {
            rec.probe_error = None;
        }
        rec.mouth = cfg.mouth;
        if cfg.mouth {
            self.start_probe(m, net, id);
        } else {
            self.stop_probe(m, net, id);
        }
    }

    /// `perform(rec, h, line)`: the line said, its end kept and its IPA shown.
    fn perform(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, line: &VoiceLine) {
        let rec = &mut self.recs[id];
        let Some(s) = rec.singer.as_mut() else { return };
        let VoiceLine::Speak { text, rate, hz, breath } = line;
        match Self::speak(m, net, s, text, *rate, *hz, *breath) {
            Ok(end) => {
                rec.line_end = rec.line_end.max(end);
                let opts = |accent| LyricOptions {
                    dictionary: s.dictionary.then(cmudict),
                    allophones: None,
                    accent: Some(accent),
                    reduce: false,
                    numbers: None,
                };
                rec.ipa =
                    resolve_accent(Some(s.accent.as_str())).and_then(|a| to_ipa(text, opts(a))).unwrap_or_default();
                rec.error = None;
            }
            Err(e) => rec.error = Some(e),
        }
    }

    /// `flushPending(rec, h)`.
    fn flush_pending(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let rec = &self.recs[id];
        if rec.pending_line.is_none() || rec.singer.is_none() || self.waiting_for_dict(rec) {
            return;
        }
        let line = self.recs[id].pending_line.take().expect("checked");
        self.perform(m, net, id, &line);
    }

    fn ensure_rec(&mut self, m: &mut Manager, id: &str) {
        if !self.recs.contains_key(id) {
            self.recs.insert(
                id.to_owned(),
                Rec {
                    singer: None,
                    probe: None,
                    generation: None,
                    voice: String::new(),
                    shape: String::new(),
                    mix: None,
                    mouth: true,
                    want_dict: false,
                    loading: false,
                    error: None,
                    probe_error: None,
                    failed_build: None,
                    pending_cfg: None,
                    pending_line: None,
                    line_end: 0.0,
                    was_busy: false,
                    ipa: String::new(),
                },
            );
            self.count(m);
        }
    }

    /// `configureSinger(nodeId, cfg)`: applied, or kept for when the plugin is loaded (which
    /// needs the kernel up).
    pub fn configure(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: SingerConfig) {
        self.ensure_rec(m, id);
        if self.current_handle(m).is_some() {
            self.apply_config(m, net, id, &cfg);
            return;
        }
        let rec = &mut self.recs[id];
        rec.pending_cfg = Some(cfg);
        if rec.error.is_none() && !rec.loading {
            rec.loading = true;
            m.want_kernel();
        }
    }

    /// `performLine(nodeId, line)`.
    pub fn perform_line(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, line: VoiceLine) {
        let Some(rec) = self.recs.get(id) else { return };
        let ready = rec.singer.is_some() && !self.waiting_for_dict(rec);
        if self.current_handle(m).is_some() && ready {
            self.perform(m, net, id, &line);
        } else if self.recs[id].error.is_none() {
            self.recs[id].pending_line = Some(line);
        }
    }

    /// `stopLine(nodeId, cfg)`: the line cut, and the singer built again.
    pub fn stop_line(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: &SingerConfig) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        rec.pending_line = None;
        if self.current_handle(m).is_none() || self.recs[id].singer.is_none() {
            return;
        }
        self.retire(m, net, id, STOP_RELEASE_SECONDS);
        self.apply_config(m, net, id, cfg);
    }

    /// `readSinger(nodeId)`: busy while the context's clock is short of the line's end.
    pub fn read(&mut self, m: &Manager, net: &mut dyn Net, id: &str) -> SingerReadout {
        let live = self.current_handle(m).is_some();
        let Some(rec) = self.recs.get_mut(id) else {
            return SingerReadout { busy: false, done: false, ipa: String::new() };
        };
        let now = if live { net.audio_time() } else { 0.0 };
        let busy = rec.line_end > 0.0 && now < rec.line_end;
        let done = rec.was_busy && !busy;
        rec.was_busy = busy;
        SingerReadout { busy, done, ipa: rec.ipa.clone() }
    }

    /// The node's singer's channel (`rec?.singer?.instrument`), for `routeSinger`.
    pub fn channel(&self, id: &str) -> Option<u32> {
        self.recs.get(id).and_then(|r| r.singer.as_ref()).map(|s| s.channel)
    }

    /// What landed as the node returns: the plugin each record asked for (`kickLoad`'s then,
    /// in the order asked), then the dictionary's import (`ensureDictionary`'s finally).
    pub fn land(&mut self, m: &mut Manager, net: &mut dyn Net) {
        if m.has_kernel() {
            let loading: Vec<String> = self.recs.iter().filter(|(_, r)| r.loading).map(|(k, _)| k.clone()).collect();
            for id in loading {
                let rec = &mut self.recs[&id];
                rec.loading = false;
                self.handle = Some(m.kernel_generation());
                if let Some(cfg) = self.recs[&id].pending_cfg.take() {
                    self.apply_config(m, net, &id, &cfg);
                }
                self.flush_pending(m, net, &id);
            }
        }
        if self.dict == Dict::Loading {
            self.dict = Dict::Loaded;
            if self.current_handle(m).is_none() {
                return;
            }
            for id in self.recs.keys().cloned().collect::<Vec<_>>() {
                let rec = &mut self.recs[&id];
                let want = rec.want_dict;
                if let Some(s) = rec.singer.as_mut() {
                    s.dictionary = want;
                }
                self.flush_pending(m, net, &id);
            }
        }
    }

    // ── Lifecycle ───────────────────────────────────────────────────────────

    /// `gcSingers(valid)`.
    pub fn gc(&mut self, m: &mut Manager, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let mut removed = false;
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            if !valid(&id) {
                self.retire(m, net, &id, RETIRE_RELEASE_SECONDS);
                self.recs.shift_remove(&id);
                self.count(m);
                m.release_ports(net, &id);
                removed = true;
            }
        }
        if removed {
            m.release_if_idle(net);
        }
    }

    /// `disposeAllSingers()` (Stop): after bellows' own, so on a kernel already gone.
    pub fn dispose_all(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            self.retire(m, net, &id, 0.0);
        }
        self.recs.clear();
        self.count(m);
        self.handle = None;
    }
}
