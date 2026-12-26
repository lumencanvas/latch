//! `bellows-workstation` (registry/audio/bellows-workstation/node.ts): a generative band from a
//! seed, played by services/audio/workstation/workstationManager.ts on the shared bellows kernel.
//! Each track plays its role's notes on its own bellows instruments (a drum track is four),
//! scheduled from bellows' clock ([`super::bellows::Manager::clock_tick`], which the host runs at
//! the start of each frame as the browser's 25 ms timer would have run since the last), arranged
//! live by energy, and reporting what just sounded.
//!
//! Export WAV (an offline render of bellows') isn't here: it is a button, not a frame.

pub mod composer;
pub mod tracks;

use super::bellows::Manager;
use super::defs::defs;
use super::params::param_default;
use super::{Audio, audio_value};
use composer::{Options, Part, Piece, compose, style_of};
use indexmap::IndexMap;
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::json::stringify;
use latch_value::number::{js_max, js_min, js_trim};
use latch_value::{Map, Value};
use tracks::{
    Role, Slot, Track, audible_tracks, default_tracks, diatonic_shift, euclid_hat, euclid_notes, keeps_note,
    macros_for, normalize_tracks, role_info, track_ports, track_value, voices_for,
};

/// `WorkstationConfig`.
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub seed: String,
    pub opts: Options,
    pub playing: bool,
    pub energy: f64,
    pub tracks: Vec<Track>,
    pub level: f64,
}

impl Config {
    fn to_value(&self) -> Value {
        Value::object(Map::from_iter([
            ("seed".to_owned(), Value::Str(self.seed.clone())),
            ("style".to_owned(), Value::Str(self.opts.style.clone())),
            ("key".to_owned(), Value::Str(self.opts.key.clone())),
            ("scale".to_owned(), Value::Str(self.opts.scale.clone())),
            ("bpm".to_owned(), Value::Num(self.opts.bpm)),
            ("playing".to_owned(), Value::Bool(self.playing)),
            ("energy".to_owned(), Value::Num(self.energy)),
            ("tracks".to_owned(), Value::array(self.tracks.iter().map(track_value).collect())),
            ("level".to_owned(), Value::Num(self.level)),
            ("reverb".to_owned(), Value::Num(0.3)),
        ]))
    }
}

/// `Hit`: a note scheduled to sound at `t` (its velocity, which no output shows, left out).
#[derive(Clone, Debug)]
struct Hit {
    part: Part,
    midi: i32,
    t: f64,
}

/// What a voice's mix was last given (`mix`, the string of these).
#[derive(Clone, Debug, PartialEq)]
struct Mix {
    level: f64,
    pan: f64,
    reverb: f64,
    delay: f64,
    macros: Vec<(String, f64)>,
}

/// One bellows instrument of a track.
struct Voice {
    ch: u32,
    sound: String,
    trim: f64,
    mix: Option<Mix>,
    engine: String,
    base: Map,
    applied: Vec<(String, f64)>,
}

/// The key a piece is composed from (`pieceKey`): seed, style, key, scale and tempo.
type PieceKey = (String, String, String, String, Option<u64>);

#[derive(Default)]
struct Rec {
    /// The kernel generation it was set up on (`gen`, -1 at first).
    generation: Option<u32>,
    /// `b`: whether it holds the kernel of its generation.
    has_kernel: bool,
    booting: bool,
    error: Option<String>,
    /// The voices wanted when last built, as (key, sound): a change rebuilds.
    sounds: Option<Vec<(String, String)>>,
    /// By `${trackId}:${slot}`, in the order made.
    voices: IndexMap<String, Voice>,
    /// Its clock subscription (`unsub`).
    unsub: Option<u64>,
    piece_key: Option<PieceKey>,
    piece: Option<Piece>,
    cfg: Option<Config>,
    cycle: u32,
    bar: usize,
    step: usize,
    pending: Vec<Hit>,
    wired: bool,
    last_bass: i32,
    last_lead: i32,
    track_hits: IndexMap<String, Vec<f64>>,
    /// Positions scheduled ahead, with when they sound: (bar, step, t).
    positions: Vec<(usize, usize, f64)>,
    heard: (usize, usize),
}

/// Every Workstation's state (`recs`) and New Seed's count for a wired seed (`seedBumps`).
#[derive(Default)]
pub struct Workstations {
    recs: IndexMap<String, Rec>,
    seed_bumps: IndexMap<String, u32>,
}

fn piece_key(cfg: &Config) -> PieceKey {
    let bpm = cfg.opts.bpm;
    // `JSON.stringify`: NaN is `null`, and 0 and -0 are both `0`.
    let bpm = (!bpm.is_nan()).then(|| if bpm == 0.0 { 0 } else { bpm.to_bits() });
    (cfg.seed.clone(), cfg.opts.style.clone(), cfg.opts.key.clone(), cfg.opts.scale.clone(), bpm)
}

/// `wantedVoices(cfg)`: the voices a config wants, by key, in order.
fn wanted_voices(cfg: &Config) -> Vec<(String, String)> {
    let style = style_of(&cfg.opts.style);
    let mut want: Vec<(String, String)> = Vec::new();
    for t in &cfg.tracks {
        for (slot, sound) in voices_for(t, style) {
            let key = format!("{}:{}", t.id, slot.name());
            match want.iter_mut().find(|(k, _)| *k == key) {
                Some(e) => e.1 = sound,
                None => want.push((key, sound)),
            }
        }
    }
    want
}

/// `setTempo(b, bpm, swing)`: the transport's tempo and swing, and the delay bus in time.
fn set_tempo(m: &mut Manager, net: &mut dyn Net, bpm: f64, swing: f64) {
    m.clock_bpm(net, bpm);
    m.clock_swing(swing, 0.5);
    m.tune_delay_bus(net, bpm);
}

/// Seconds in one 16th at a tempo.
fn sixteenth(bpm: f64) -> f64 {
    60.0 / bpm / 4.0
}

impl Workstations {
    /// `applyMix(rec, tracks, style)`: each track's level, pan, sends and macros onto its voices,
    /// only where they changed.
    fn apply_mix(m: &mut Manager, net: &mut dyn Net, rec: &mut Rec, tracks: &[Track], style: &str) {
        let verb = m.reverb_bus(net);
        let echo = m.delay_bus(net);
        let style = style_of(style);
        for t in tracks {
            let macros = macros_for(t, style);
            let prefix = format!("{}:", t.id);
            for (k, v) in rec.voices.iter_mut() {
                let Some(part) = k.strip_prefix(&prefix) else { continue };
                let mix =
                    Mix { level: t.level, pan: t.pan, reverb: t.reverb, delay: t.delay, macros: t.macros.clone() };
                if v.mix.as_ref() == Some(&mix) {
                    continue;
                }
                v.mix = Some(mix);
                Manager::channel_gain(net, v.ch, v.trim * t.level);
                Manager::channel_pan(net, v.ch, t.pan);
                if let Some(bus) = verb {
                    Manager::channel_send(net, v.ch, bus, t.reverb);
                }
                if let Some(bus) = echo {
                    Manager::channel_send(net, v.ch, bus, t.delay);
                }
                // Macros this voice takes (a kit's are per drum); a macro reset puts the built value back.
                let mut want: Vec<(String, f64)> = Vec::new();
                for mc in &macros {
                    if mc.target.is_some_and(|p| p.id() != part) {
                        continue;
                    }
                    if let Some(&(_, value)) = t.macros.iter().find(|(k, _)| *k == mc.key) {
                        let value = js_min(mc.max, js_max(mc.min, value));
                        match want.iter_mut().find(|(p, _)| p == mc.param) {
                            Some(e) => e.1 = value,
                            None => want.push((mc.param.to_owned(), value)),
                        }
                    }
                }
                for (param, value) in &want {
                    if v.applied.iter().find(|(p, _)| p == param).map(|(_, x)| *x) != Some(*value) {
                        m.channel_param(net, v.ch, param, *value);
                    }
                }
                for (param, _) in &v.applied {
                    if want.iter().any(|(p, _)| p == param) {
                        continue;
                    }
                    let back = match v.base.get(param) {
                        Some(Value::Num(n)) => Some(*n),
                        _ => param_default(&v.engine, param),
                    };
                    if let Some(back) = back {
                        m.channel_param(net, v.ch, param, back);
                    }
                }
                v.applied = want;
            }
        }
    }

    /// `buildInstruments(rec, b, cfg)`: keep the voices already right, free the ones no track
    /// wants (or that changed sound), build the new ones.
    fn build_instruments(m: &mut Manager, net: &mut dyn Net, rec: &mut Rec, cfg: &Config) {
        let want = wanted_voices(cfg);
        for k in rec.voices.keys().cloned().collect::<Vec<_>>() {
            if want.iter().find(|(w, _)| *w == k).map(|(_, s)| s) == Some(&rec.voices[&k].sound) {
                continue;
            }
            let v = rec.voices.shift_remove(&k).expect("a voice it holds");
            m.free_channel(net, v.ch, 0.5);
        }
        for (k, id) in &want {
            if rec.voices.contains_key(k) {
                continue;
            }
            let voice = match defs().preset(id) {
                Some(preset) => {
                    let ch = m.new_voice(net, &preset.engine_id, preset.params.clone());
                    if !preset.fx.is_empty() {
                        Manager::channel_fx(net, ch, &preset.fx);
                    }
                    Voice {
                        ch,
                        sound: id.clone(),
                        trim: preset.gain.unwrap_or(0.8),
                        mix: None,
                        engine: preset.engine_id.clone(),
                        base: preset.params.clone(),
                        applied: Vec::new(),
                    }
                }
                None => Voice {
                    ch: m.new_voice(net, id, Map::new()),
                    sound: id.clone(),
                    trim: 0.8,
                    mix: None,
                    engine: id.clone(),
                    base: Map::new(),
                    applied: Vec::new(),
                },
            };
            rec.voices.insert(k.clone(), voice);
        }
        rec.sounds = Some(want);
        Self::apply_mix(m, net, rec, &cfg.tracks, &cfg.opts.style);
    }

    /// `stopClock(rec)`: its subscription dropped; the transport stops when no band plays.
    fn stop_clock(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let rec = &mut self.recs[id];
        if let Some(sub) = rec.unsub.take() {
            m.clock_off(sub);
        }
        rec.pending.clear();
        if !self.recs.values().any(|r| r.unsub.is_some()) {
            m.clock_stop(net);
        }
    }

    /// `startClock(rec, b)`.
    fn start_clock(m: &mut Manager, net: &mut dyn Net, id: &str, rec: &mut Rec) {
        if rec.unsub.is_some() {
            return;
        }
        let Some(piece) = &rec.piece else { return };
        set_tempo(m, net, piece.bpm, piece.swing);
        rec.step = 0;
        rec.positions.clear();
        rec.unsub = Some(m.clock_at(0.25, id));
        m.clock_start(net);
    }

    /// `configureWorkstation(nodeId, cfg)`: this frame's settings; asks for the kernel on first
    /// play, which lands as the node returns ([`Workstations::land`]).
    fn configure(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: Config) {
        let generation = m.kernel_generation();
        let rec = self.recs.entry(id.to_owned()).or_default();
        if rec.generation != Some(generation) {
            rec.unsub = None;
            rec.voices.clear();
            rec.sounds = None;
            rec.has_kernel = false;
            rec.generation = Some(generation);
        }
        let key = piece_key(&cfg);
        let playing = cfg.playing;
        if rec.cfg.as_ref() != Some(&cfg) {
            net.workstation_plays(id, &cfg.to_value());
        }
        rec.cfg = Some(cfg);
        let cfg = rec.cfg.as_ref().expect("just set");
        if rec.piece_key.as_ref() != Some(&key) {
            rec.piece_key = Some(key);
            rec.cycle = 0;
            rec.bar = 0;
            rec.positions.clear();
            rec.heard = (0, 0);
            let piece = compose(&cfg.seed, &cfg.opts, 0);
            if rec.has_kernel && rec.unsub.is_some() {
                set_tempo(m, net, piece.bpm, piece.swing);
            }
            rec.piece = Some(piece);
        }
        let cfg = rec.cfg.clone().expect("just set");
        if !rec.voices.is_empty() {
            Self::apply_mix(m, net, rec, &cfg.tracks, &cfg.opts.style);
        }
        if !playing {
            if rec.unsub.is_some() {
                self.stop_clock(m, net, id);
            }
            return;
        }
        if rec.has_kernel && rec.sounds.as_ref() == Some(&wanted_voices(&cfg)) {
            Self::start_clock(m, net, id, rec);
            return;
        }
        if rec.booting {
            return;
        }
        rec.booting = true;
        m.want_kernel();
    }

    /// The kernel asked for in [`Workstations::configure`] is up (`acquireBellows().then`): the
    /// instruments built and routed, and the clock started if it plays.
    fn land(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        if !rec.booting || !m.has_kernel() {
            return;
        }
        rec.has_kernel = true;
        rec.generation = Some(m.kernel_generation());
        let cfg = rec.cfg.clone().expect("configured before it boots");
        Self::build_instruments(m, net, rec, &cfg);
        let chans: Vec<u32> = rec.voices.values().map(|v| v.ch).collect();
        for ch in chans {
            m.route_channel(net, id, Some(ch), rec.wired);
        }
        rec.error = None;
        if cfg.playing {
            Self::start_clock(m, net, id, rec);
        }
        rec.booting = false;
    }

    /// `routeWorkstation(nodeId, wired)`: every voice to the node's Audio output when it is wired.
    fn route(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, wired: bool) -> Option<String> {
        let rec = self.recs.get_mut(id)?;
        rec.wired = wired;
        let mut out = None;
        let chans: Vec<u32> = rec.voices.values().map(|v| v.ch).collect();
        for ch in chans {
            out = m.route_channel(net, id, Some(ch), wired).or(out);
        }
        out
    }

    /// One 16th of the piece at `t` (`tick(rec, t)`): every audible track's notes there.
    pub fn tick(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, t: f64) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        let (Some(piece), Some(cfg)) = (rec.piece.as_ref(), rec.cfg.as_ref()) else { return };
        let bar = &piece.bars[rec.bar];
        let s = rec.step;
        let style = style_of(piece.style);
        let energy = js_max(0.0, js_min(1.2, bar.energy + cfg.energy * 0.5));
        let len = sixteenth(piece.bpm);
        let tonic_pc = composer::KEYS.iter().position(|k| *k == piece.key).map_or(-1, |i| i as i32);
        let vel_of = |v: f64| js_min(1.0, v * (0.75 + energy * 0.3) * cfg.level);
        let mut played: Vec<(String, u32, i32, f64, i32)> = Vec::new();
        let mut pending: Vec<Hit> = Vec::new();
        let mut heard: Vec<usize> = Vec::new();
        let voice = |key: String| rec.voices.get(&key).map(|v| v.ch);
        for tr in audible_tracks(&cfg.tracks) {
            let info = role_info(tr.role);
            let shift = if tr.role == Role::Drums { 0 } else { tr.octave as i32 * 12 };
            let any = || voice(format!("{}:any", tr.id));
            if tr.hits > 0.0 && tr.role != Role::Drums {
                // Its own rhythm: what the role is playing, on the track's Euclidean pattern.
                if energy < style.enter(info.enter) {
                    continue;
                }
                for (n, nt) in euclid_notes(tr, bar, s).into_iter().enumerate() {
                    if !keeps_note(tr, &piece.seed, rec.bar, s, n) {
                        continue;
                    }
                    let midi = if tr.role == Role::Harmony {
                        diatonic_shift(nt.midi, tonic_pc, &piece.scale, -2)
                    } else {
                        nt.midi
                    } + shift;
                    let vel = vel_of(nt.vel);
                    if let Some(ch) = any() {
                        played.push((tr.id.clone(), ch, midi, vel, nt.len));
                        if tr.role == Role::Bass || tr.role == Role::Lead {
                            let part = if tr.role == Role::Bass { Part::Bass } else { Part::Lead };
                            pending.push(Hit { part, midi: nt.midi, t });
                        }
                    }
                }
                continue;
            }
            if tr.role == Role::Drums && tr.hits > 0.0 {
                // The hats on the track's own pattern; kick, snare and clap keep the groove below.
                if let Some((midi, v)) = euclid_hat(tr, s)
                    && energy >= style.enter(Part::Hat)
                    && keeps_note(tr, &piece.seed, rec.bar, s, 99)
                {
                    let vel = vel_of(v);
                    if let Some(ch) = voice(format!("{}:hat", tr.id)) {
                        played.push((tr.id.clone(), ch, midi, vel, 1));
                        pending.push(Hit { part: Part::Hat, midi, t });
                    }
                }
            }
            if tr.role == Role::Pad {
                // A pad holds the bar's chord, whatever the style's chords do.
                if s != 0 || energy < style.enter(Part::Chords) {
                    continue;
                }
                for (n, &m) in bar.chord.midi.iter().enumerate() {
                    if keeps_note(tr, &piece.seed, rec.bar, s, n)
                        && let Some(ch) = any()
                    {
                        played.push((tr.id.clone(), ch, m + shift, vel_of(0.5), 16));
                    }
                }
                continue;
            }
            for (n, e) in bar.events.iter().enumerate() {
                if e.step != s || energy < style.enter(e.part) {
                    continue;
                }
                let harmony = tr.role == Role::Harmony && e.part == Part::Lead;
                if !harmony && !info.parts.contains(&e.part) {
                    continue;
                }
                if tr.role == Role::Drums && tr.hits > 0.0 && e.part == Part::Hat {
                    continue; // its own hats, above
                }
                if !keeps_note(tr, &piece.seed, rec.bar, s, n) {
                    continue;
                }
                let midi = if harmony { diatonic_shift(e.midi, tonic_pc, &piece.scale, -2) } else { e.midi } + shift;
                let slot = if tr.role == Role::Drums { Slot::Drum(e.part) } else { Slot::Any };
                let vel = vel_of(e.vel);
                if let Some(ch) = voice(format!("{}:{}", tr.id, slot.name())) {
                    played.push((tr.id.clone(), ch, midi, vel, e.len));
                    if !harmony && !heard.contains(&n) {
                        heard.push(n);
                        pending.push(Hit { part: e.part, midi: e.midi, t });
                    }
                }
            }
        }
        for (track, ch, midi, vel, steps) in played {
            m.play_note(net, ch, f64::from(midi), vel, t, f64::from(steps) * len * 0.95);
            let times = rec.track_hits.entry(track).or_default();
            if times.last() != Some(&t) {
                times.push(t);
            }
            if times.len() > 8 {
                times.remove(0);
            }
        }
        rec.pending.extend(pending);
        if rec.pending.len() > 256 {
            let over = rec.pending.len() - 256;
            rec.pending.drain(..over);
        }
        rec.positions.push((rec.bar, s, t));
        if rec.positions.len() > 64 {
            let over = rec.positions.len() - 64;
            rec.positions.drain(..over);
        }
        // Advance: 16 steps a bar, then the next bar of the form; a new cycle varies the details.
        rec.step += 1;
        if rec.step >= 16 {
            rec.step = 0;
            rec.bar += 1;
            if rec.bar >= rec.piece.as_ref().map_or(0, |p| p.bars.len()) {
                rec.bar = 0;
                rec.cycle += 1;
                let cfg = rec.cfg.as_ref().expect("a piece has its config");
                rec.piece = Some(compose(&cfg.seed, &cfg.opts, rec.cycle));
            }
        }
    }

    /// `retire(id, rec, releaseSeconds)`: its clock stopped, its instruments freed, its ports let go.
    fn retire(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, release: f64) {
        self.stop_clock(m, net, id);
        let rec = &mut self.recs[id];
        for (_, v) in rec.voices.drain(..) {
            m.free_channel(net, v.ch, release);
        }
        rec.sounds = None;
        m.release_ports(net, id);
    }

    /// `gcWorkstations(valid)`.
    pub fn gc(&mut self, m: &mut Manager, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let mut removed = false;
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            if valid(&id) {
                continue;
            }
            self.retire(m, net, &id, 1.0);
            self.recs.shift_remove(&id);
            self.seed_bumps.shift_remove(&id);
            removed = true;
        }
        if removed {
            m.release_if_idle(net);
        }
    }

    /// `disposeAllWorkstations()` (Stop).
    pub fn dispose_all(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            self.retire(m, net, &id, 0.0);
        }
        self.recs.clear();
        self.seed_bumps.clear();
    }

    /// Whether a band is playing on the kernel (`registerKernelClient`'s count).
    pub fn live(&self) -> bool {
        self.recs.values().any(|r| r.unsub.is_some())
    }
}

/// `styleIdOf(raw, fallback)`: a style from an id or a name, any case.
fn style_id_of(raw: &str, fallback: &str) -> String {
    let v = js_trim(raw).to_lowercase();
    composer::STYLES
        .iter()
        .find(|s| s.id == v || s.name.to_lowercase() == v)
        .map_or_else(|| fallback.to_owned(), |s| s.id.to_owned())
}

/// `nextSeed(seed)`: rain, rain+1, rain+2 … (`/^(.*)\+(\d+)$/`, whose `.` stops at a line break).
fn next_seed(seed: &str) -> String {
    if let Some((head, n)) = seed.rsplit_once('+')
        && !n.is_empty()
        && n.bytes().all(|c| c.is_ascii_digit())
        && !head.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
    {
        let next = latch_value::number::string_to_number(n) + 1.0;
        return format!("{head}+{}", latch_value::number::number_to_string(next));
    }
    format!("{seed}+1")
}

/// `tracksOf(ctx)`: wired or the panel's; a wired level inlet sets that track's level.
fn tracks_of(ctx: &Ctx<'_>) -> Vec<Track> {
    let raw = match ctx.input("tracks") {
        v if v.is_nullish() => ctx.control("tracks"),
        v => v,
    };
    normalize_tracks(raw)
        .into_iter()
        .map(|mut t| {
            if let Value::Num(v) = ctx.input(&format!("level_{}", t.id))
                && v.is_finite()
            {
                t.level = js_min(1.5, js_max(0.0, *v));
            }
            t
        })
        .collect()
}

/// `activityOf(tracks, hits, now)`: 1 as a track plays, back to 0 over 0.3 s.
fn activity_of(tracks: &[Track], hits: &IndexMap<String, Vec<f64>>, now: f64) -> Value {
    Value::array(
        tracks
            .iter()
            .map(|t| {
                let mut a: f64 = 0.0;
                for &h in hits.get(&t.id).map(Vec::as_slice).unwrap_or(&[]) {
                    if h <= now {
                        a = js_max(a, 1.0 - (now - h) / 0.3);
                    }
                }
                Value::Num(a)
            })
            .collect(),
    )
}

#[derive(Default)]
pub struct BellowsWorkstation;

impl Node for BellowsWorkstation {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        // An empty wired Seed (a cleared Textbox) played "latch", not the typed seed.
        let mut base = ctx.wired_or_typed("seed", "latch");
        let seed_is_wired = match ctx.input("seed") {
            Value::Str(s) => !js_trim(s).is_empty(),
            Value::Num(n) => !js_trim(&latch_value::number::number_to_string(*n)).is_empty(),
            _ => false,
        };
        let pressed = ctx.trig("next");
        let mut control_updates = None;
        let mut bump_now = false;
        if pressed && !seed_is_wired {
            // Into the Seed field, so the song is saved with the flow.
            base = next_seed(&base);
            control_updates = Some(Value::object(Map::from_iter([("seed".to_owned(), Value::Str(base.clone()))])));
        } else if pressed {
            bump_now = true;
        }
        let tracks = tracks_of(ctx);
        let typed_style = latch_value::number::to_js_string(&ctx.control_or("style", Value::from("")));
        let opts = Options {
            // A wired style that is empty or no style's name leaves the chosen one.
            style: style_id_of(&ctx.wired_or_typed("style", ""), &style_id_of(&typed_style, "lofi")),
            key: ctx.str("key", "auto"),
            scale: ctx.str("scale", "auto"),
            bpm: js_max(0.0, js_min(220.0, ctx.num("bpm", 0.0))),
        };
        let playing = ctx.bool("playing", true);
        let energy = js_max(-1.0, js_min(1.0, ctx.num("energy", 0.0)));
        let level = js_max(0.0, js_min(1.5, ctx.num("level", 0.8)));
        let wired = ctx.output_wired("audio");
        let ports = track_ports(&tracks);
        let ports_changed = stringify(&ports) != stringify(&ctx.control_or("_dynamicInputs", Value::array(Vec::new())));
        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else {
            return Ok(Outputs::from_iter([("audio".to_owned(), Value::Null)]));
        };
        let Audio { bellows: m, workstations: ws, .. } = audio;
        if bump_now {
            *ws.seed_bumps.entry(id.clone()).or_default() += 1;
        }
        // A wired seed can't be written back, so New Seed steps from it until Stop.
        let bump = if seed_is_wired { ws.seed_bumps.get(&id).copied().unwrap_or(0) } else { 0 };
        let seed = if bump > 0 { format!("{base}+{bump}") } else { base };
        let cfg = Config { seed: seed.clone(), opts, playing, energy, tracks: tracks.clone(), level };
        ws.configure(m, net, &id, cfg);
        let mut out = Outputs::new();
        out.insert("audio".into(), audio_value(ws.route(m, net, &id, wired)));
        out.insert("seedOut".into(), Value::Str(seed));
        if let Some(u) = control_updates {
            out.insert("_controlUpdates".into(), u);
        }
        // Each track's level inlet follows the track list (a wired Tracks list too).
        if ports_changed {
            out.insert("_dynamicInputs".into(), ports);
        }
        let now = net.audio_time();
        let rec = ws.recs.get_mut(&id);
        out.insert("_error".into(), rec.as_ref().and_then(|r| r.error.clone()).map_or(Value::Null, Value::Str));
        for port in ["kick", "snare", "hat", "leadHit"] {
            out.insert(port.into(), Value::Num(0.0));
        }
        match rec {
            Some(rec) if rec.piece.is_some() => {
                // `readWorkstation(nodeId, now)`: notes whose time has come, taken once, and the
                // position being heard (the clock runs ahead of the speakers).
                let (due, keep): (Vec<Hit>, Vec<Hit>) = rec.pending.drain(..).partition(|h| h.t <= now);
                rec.pending = keep;
                for h in &due {
                    match h.part {
                        Part::Bass => rec.last_bass = h.midi,
                        Part::Lead => rec.last_lead = h.midi,
                        _ => {}
                    }
                }
                let mut k = None;
                for (i, p) in rec.positions.iter().enumerate() {
                    if p.2 > now {
                        break;
                    }
                    k = Some(i);
                }
                if let Some(k) = k {
                    rec.heard = (rec.positions[k].0, rec.positions[k].1);
                    rec.positions.drain(..=k);
                }
                let piece = rec.piece.as_ref().expect("checked");
                let bar = piece.bars.get(rec.heard.0).unwrap_or(&piece.bars[0]);
                for h in &due {
                    let port = match h.part {
                        Part::Kick => "kick",
                        Part::Snare | Part::Clap => "snare",
                        Part::Hat => "hat",
                        Part::Lead => "leadHit",
                        _ => continue,
                    };
                    out.insert(port.into(), Value::Num(1.0));
                }
                out.insert("bass".into(), Value::Num(f64::from(rec.last_bass)));
                out.insert("lead".into(), Value::Num(f64::from(rec.last_lead)));
                out.insert("chord".into(), Value::Str(bar.chord.name.clone()));
                out.insert(
                    "chordNotes".into(),
                    Value::array(bar.chord.midi.iter().map(|&m| Value::Num(f64::from(m))).collect()),
                );
                out.insert("section".into(), Value::from(bar.section));
                out.insert("bar".into(), Value::Num(rec.heard.0 as f64));
                out.insert("step".into(), Value::Num(rec.heard.1 as f64));
                out.insert("intensity".into(), Value::Num(bar.energy));
                out.insert(
                    "song".into(),
                    Value::Str(format!(
                        "{} {}, {} BPM",
                        piece.key,
                        piece.scale,
                        latch_value::number::number_to_string(piece.bpm)
                    )),
                );
                out.insert("activity".into(), activity_of(&tracks, &rec.track_hits, now));
            }
            _ => {
                out.insert("activity".into(), Value::array(tracks.iter().map(|_| Value::Num(0.0)).collect()));
            }
        }
        // What waited on the kernel lands as the node returns: the boot, then this band's instruments.
        m.land_boot(net);
        ws.land(m, net, &id);
        Ok(out)
    }
}

/// Version 2 (1.10): the five part switches became a track list; a 1.0 node gets the same band as
/// tracks, the parts it had switched off muted, with the 1.0 band's own sends (no delay).
pub fn migrate(data: &Map, from: u32) -> Map {
    if from >= 2 {
        return data.clone();
    }
    const SWITCHES: [(&str, &str); 5] =
        [("drums", "drums"), ("bassOn", "bass"), ("chordsOn", "chords"), ("leadOn", "lead"), ("arpOn", "arp")];
    let mut out: Map = data
        .iter()
        .filter(|(k, _)| !SWITCHES.iter().any(|(s, _)| s == k))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let reverb = |role: &str| match role {
        "drums" | "arp" => 0.2,
        "chords" | "lead" => 0.35,
        _ => 0.0,
    };
    let tracks: Vec<Track> = default_tracks()
        .into_iter()
        .map(|mut t| {
            let role = role_info(t.role).name;
            let switch = SWITCHES.iter().find(|(_, r)| *r == role).map(|(s, _)| *s);
            t.mute = switch.is_some_and(|s| matches!(data.get(s), Some(Value::Bool(false))));
            t.delay = 0.0;
            t.reverb = reverb(role);
            t
        })
        .collect();
    out.insert("tracks".into(), Value::array(tracks.iter().map(track_value).collect()));
    out.insert("_dynamicInputs".into(), track_ports(&tracks));
    out
}

// Notes reach the kernel as frequencies, `Math.pow` (V8's) against `js_pow`, as the instruments'.
pub const NODES: &[Ported] =
    &[Ported::new::<BellowsWorkstation>("bellows-workstation").parity(Parity::Ulps(4)).migrate(migrate)];
