//! The Bellows Workstation's tracks (services/audio/workstation/tracks.ts): how many instruments
//! play, what each plays and on which sound, with its own level, pan, octave, density, sends,
//! rhythm and macros, like a strip on the bellows workbench.

use super::composer::{Bar, Part, Style, euclid, scale};
use crate::audio::defs::defs;
use latch_value::number::{js_max, js_min, js_round, js_trim, string_to_number};
use latch_value::{Map, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Drums,
    Bass,
    Chords,
    Pad,
    Lead,
    Harmony,
    Arp,
}

pub struct RoleInfo {
    pub id: Role,
    pub name: &'static str,
    pub label: &'static str,
    /// The composer parts this role plays (Pad and Harmony are made from the chords and the lead).
    pub parts: &'static [Part],
    /// The part whose energy threshold brings this role in.
    pub enter: Part,
    pub reverb: f64,
    pub delay: f64,
}

pub const ROLES: [RoleInfo; 7] = [
    RoleInfo {
        id: Role::Drums,
        name: "drums",
        label: "Drums",
        parts: &[Part::Kick, Part::Snare, Part::Hat, Part::Clap],
        enter: Part::Kick,
        reverb: 0.1,
        delay: 0.06,
    },
    RoleInfo {
        id: Role::Bass,
        name: "bass",
        label: "Bass",
        parts: &[Part::Bass],
        enter: Part::Bass,
        reverb: 0.0,
        delay: 0.0,
    },
    RoleInfo {
        id: Role::Chords,
        name: "chords",
        label: "Chords",
        parts: &[Part::Chords],
        enter: Part::Chords,
        reverb: 0.35,
        delay: 0.05,
    },
    RoleInfo { id: Role::Pad, name: "pad", label: "Pad", parts: &[], enter: Part::Chords, reverb: 0.5, delay: 0.05 },
    RoleInfo {
        id: Role::Lead,
        name: "lead",
        label: "Lead",
        parts: &[Part::Lead],
        enter: Part::Lead,
        reverb: 0.35,
        delay: 0.2,
    },
    RoleInfo {
        id: Role::Harmony,
        name: "harmony",
        label: "Harmony",
        parts: &[],
        enter: Part::Lead,
        reverb: 0.35,
        delay: 0.2,
    },
    RoleInfo {
        id: Role::Arp,
        name: "arp",
        label: "Arpeggio",
        parts: &[Part::Arp],
        enter: Part::Arp,
        reverb: 0.2,
        delay: 0.3,
    },
];

pub fn role_info(r: Role) -> &'static RoleInfo {
    ROLES.iter().find(|x| x.id == r).unwrap_or(&ROLES[0])
}

fn role_named(name: &str) -> Option<Role> {
    ROLES.iter().find(|x| x.name == name).map(|x| x.id)
}

pub const MAX_TRACKS: usize = 8;

#[derive(Clone, Debug, PartialEq)]
pub struct Track {
    pub id: String,
    pub role: Role,
    /// A bellows preset or engine id; '' plays the style's choice for the role.
    pub sound: String,
    pub level: f64,
    pub pan: f64,
    pub octave: f64,
    pub density: f64,
    pub reverb: f64,
    pub delay: f64,
    pub hits: f64,
    pub rot: f64,
    /// Engine settings by macro key, in the order given.
    pub macros: Vec<(String, f64)>,
    pub mute: bool,
    pub solo: bool,
}

/// `newTrack(role, id)`.
pub fn new_track(role: Role, id: String) -> Track {
    let r = role_info(role);
    Track {
        id,
        role,
        sound: String::new(),
        level: 1.0,
        pan: 0.0,
        octave: 0.0,
        density: 1.0,
        reverb: r.reverb,
        delay: r.delay,
        hits: 0.0,
        rot: 0.0,
        macros: Vec::new(),
        mute: false,
        solo: false,
    }
}

/// A track as the app saves it (`Track`'s fields in its order).
pub fn track_value(t: &Track) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), Value::Str(t.id.clone()));
    o.insert("role".into(), Value::Str(role_info(t.role).name.into()));
    o.insert("sound".into(), Value::Str(t.sound.clone()));
    for (k, v) in
        [("level", t.level), ("pan", t.pan), ("octave", t.octave), ("density", t.density), ("reverb", t.reverb)]
    {
        o.insert(k.into(), Value::Num(v));
    }
    for (k, v) in [("delay", t.delay), ("hits", t.hits), ("rot", t.rot)] {
        o.insert(k.into(), Value::Num(v));
    }
    o.insert("macros".into(), Value::object(t.macros.iter().map(|(k, v)| (k.clone(), Value::Num(*v))).collect()));
    o.insert("mute".into(), Value::Bool(t.mute));
    o.insert("solo".into(), Value::Bool(t.solo));
    Value::object(o)
}

// ── Macros: two or three settings per engine, the bellows workbench's picks ──────────────────

pub struct Macro {
    /// The key in `Track::macros`: the param, or `part.param` for one drum of the kit.
    pub key: String,
    pub param: &'static str,
    pub min: f64,
    pub max: f64,
    pub target: Option<Part>,
}

fn m(param: &'static str, min: f64, max: f64, target: Option<Part>) -> Macro {
    let key = match target {
        Some(t) => format!("{}.{param}", t.id()),
        None => param.to_owned(),
    };
    Macro { key, param, min, max, target }
}

fn engine_macros(engine: &str) -> Vec<Macro> {
    let list: &[(&'static str, f64, f64)] = match engine {
        "va" => &[("cutoff", 120.0, 12000.0), ("resonance", 0.0, 0.95), ("envAmount", 0.0, 5.0)],
        "fm" => &[("brightness", 0.0, 2.0), ("feedback", 0.0, 1.0), ("decay", 0.05, 4.0)],
        "additive" => &[("rolloff", 0.3, 1.0), ("inharm", 0.0, 0.02), ("decay", 0.1, 12.0)],
        "wavetable" => &[("position", 0.0, 1.0), ("scanDepth", 0.0, 1.0), ("cutoff", 120.0, 14000.0)],
        "pluck" => &[("damp", 0.0, 1.0), ("pickPos", 0.02, 0.95), ("decay", 0.2, 8.0)],
        "string" => &[("damp", 0.0, 1.0), ("sustain", 0.0, 1.0), ("bow", 0.0, 1.0)],
        "tube" => &[("breath", 0.0, 1.0), ("noise", 0.0, 1.0)],
        "modal" => &[("brightness", 0.0, 1.0), ("decay", 0.1, 10.0), ("strikeHardness", 0.0, 1.0)],
        "westcoast" => &[("foldAmount", 0.0, 1.0), ("lpgColor", 0.0, 1.0), ("lpgDecay", 0.02, 3.0)],
        "formant" => &[("vowel", 0.0, 4.0), ("breath", 0.0, 1.0), ("vibratoDepth", 0.0, 2.0)],
        "harmonic" => &[("brightness", 0.0, 1.0), ("evenOdd", 0.0, 1.0), ("noiseMix", 0.0, 1.0)],
        _ => &[],
    };
    list.iter().map(|&(p, lo, hi)| m(p, lo, hi, None)).collect()
}

fn kit_macros() -> Vec<Macro> {
    vec![
        m("drive", 0.0, 10.0, Some(Part::Kick)),
        m("tone", 0.0, 1.0, Some(Part::Snare)),
        m("decay", 0.02, 0.35, Some(Part::Hat)),
    ]
}

/// `engineOf(sound)`: a preset's engine, the engine itself, or ''.
pub fn engine_of(sound: &str) -> String {
    let d = defs();
    match d.preset(sound) {
        Some(p) => p.engine_id.clone(),
        None if d.engines.iter().any(|e| e == sound) => sound.to_owned(),
        None => String::new(),
    }
}

/// `macrosFor(track, style)`: the kit's three for a drum kit, else its engine's.
pub fn macros_for(track: &Track, style: &Style) -> Vec<Macro> {
    if track.role == Role::Drums && track.sound.is_empty() {
        return kit_macros();
    }
    engine_macros(&engine_of(&sound_for(track, style)))
}

/// One note a track with its own rhythm plays.
pub struct TrackNote {
    pub midi: i32,
    pub vel: f64,
    pub len: i32,
}

/// `euclidNotes(track, bar, step)`: nothing off the track's pattern; on it, what its role plays
/// then (the composer's note sounding, or the latest in the bar), or the bar's chord.
pub fn euclid_notes(track: &Track, bar: &Bar, step: usize) -> Vec<TrackNote> {
    if track.hits <= 0.0 || track.role == Role::Drums {
        return Vec::new();
    }
    let pat = euclid(track.hits, 16, track.rot as i64);
    if !pat[step] {
        return Vec::new();
    }
    let mut next = 1;
    while next < 16 && !pat[(step + next) % 16] {
        next += 1;
    }
    let next = next as i32;
    let index = pat[..step].iter().filter(|v| **v).count();
    let voicing = &bar.chord.midi;
    let latest = |part: Part| {
        let mut best: Option<&super::composer::NoteEvent> = None;
        for e in &bar.events {
            if e.part == part && e.step <= step && best.is_none_or(|b| e.step >= b.step) {
                best = Some(e);
            }
        }
        best
    };
    match track.role {
        Role::Bass => {
            let root = match latest(Part::Bass) {
                Some(e) => e.midi,
                None => {
                    let lift = (f64::from((voicing[0] - 52).max(0)) / 12.0).ceil() as i32;
                    voicing[0] - 12 * lift
                }
            };
            vec![TrackNote { midi: root, vel: 0.8, len: next.min(4) }]
        }
        Role::Chords | Role::Pad => {
            let vel = if track.role == Role::Pad { 0.5 } else { 0.58 };
            voicing.iter().map(|&m| TrackNote { midi: m, vel, len: next }).collect()
        }
        Role::Lead | Role::Harmony => {
            let midi = match latest(Part::Lead) {
                Some(e) => e.midi,
                None => voicing[index % voicing.len()] + 12,
            };
            vec![TrackNote { midi, vel: 0.66, len: next.min(4) }]
        }
        Role::Arp => {
            let tones: Vec<i32> = voicing.iter().copied().chain(voicing.iter().map(|m| m + 12)).collect();
            vec![TrackNote { midi: tones[index % tones.len()], vel: 0.45, len: 1 }]
        }
        Role::Drums => Vec::new(),
    }
}

/// `euclidHat(track, step)`: the hats a drum track with its own rhythm plays (accents on the beat).
pub fn euclid_hat(track: &Track, step: usize) -> Option<(i32, f64)> {
    if track.role != Role::Drums || track.hits <= 0.0 {
        return None;
    }
    euclid(track.hits, 16, track.rot as i64)[step].then_some((42, if step.is_multiple_of(4) { 0.68 } else { 0.44 }))
}

/// `defaultTracks()`.
pub fn default_tracks() -> Vec<Track> {
    [Role::Drums, Role::Bass, Role::Chords, Role::Lead, Role::Arp]
        .into_iter()
        .enumerate()
        .map(|(i, r)| new_track(r, format!("t{}", i + 1)))
        .collect()
}

/// `nextTrackId(tracks)`.
pub fn next_track_id(tracks: &[Track]) -> String {
    (1..).map(|i| format!("t{i}")).find(|id| !tracks.iter().any(|t| &t.id == id)).expect("an unused id")
}

/// `num(v, lo, hi, dflt)`: a number, or a non-blank string as `Number`; finite, clamped.
fn num(v: &Value, lo: f64, hi: f64, dflt: f64) -> f64 {
    let n = match v {
        Value::Num(n) => *n,
        Value::Str(s) if !js_trim(s).is_empty() => string_to_number(s),
        _ => f64::NAN,
    };
    if n.is_finite() { js_min(hi, js_max(lo, n)) } else { dflt }
}

/// `/^[a-z0-9][a-z0-9-]{0,40}$/`.
fn is_sound(s: &str) -> bool {
    let b = s.as_bytes();
    let word = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    !b.is_empty() && b.len() <= 41 && word(&b[0]) && b[1..].iter().all(|c| word(c) || *c == b'-')
}

/// `/^[a-z0-9_-]{1,12}$/i`.
fn is_track_id(s: &str) -> bool {
    (1..=12).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

/// `/^([a-z]+\.)?[a-zA-Z]{1,24}$/`.
fn is_macro_key(k: &str) -> bool {
    let (part, name) = match k.split_once('.') {
        Some((p, n)) => (Some(p), n),
        None => (None, k),
    };
    part.is_none_or(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_lowercase()))
        && (1..=24).contains(&name.len())
        && name.bytes().all(|c| c.is_ascii_alphabetic())
}

/// `normalizeTracks(raw)`: a usable track list from saved data or a wired Tracks input.
pub fn normalize_tracks(raw: &Value) -> Vec<Track> {
    let Value::Array(items) = raw else { return default_tracks() };
    if items.is_empty() {
        return default_tracks();
    }
    let mut out: Vec<Track> = Vec::new();
    for item in items.iter().take(MAX_TRACKS) {
        let field = |name: &str| -> Value {
            match item {
                Value::Object(o) => o.get(name).cloned().unwrap_or(Value::Undefined),
                _ => Value::Undefined,
            }
        };
        let role = match item {
            Value::Str(s) => role_named(s),
            Value::Object(_) => match field("role") {
                Value::Str(s) => role_named(&s),
                _ => None,
            },
            _ => None,
        };
        let Some(role) = role else { continue };
        let id = match field("id") {
            Value::Str(s) if is_track_id(&s) && !out.iter().any(|t| t.id == s) => s,
            _ => next_track_id(&out),
        };
        let base = new_track(role, id);
        let sound = match field("sound") {
            Value::Str(s) if s.is_empty() || is_sound(&s) => s,
            _ => String::new(),
        };
        out.push(Track {
            sound,
            level: num(&field("level"), 0.0, 1.5, base.level),
            pan: num(&field("pan"), -1.0, 1.0, 0.0),
            octave: js_round(num(&field("octave"), -2.0, 2.0, 0.0)),
            density: num(&field("density"), 0.0, 1.0, 1.0),
            reverb: num(&field("reverb"), 0.0, 1.0, base.reverb),
            delay: num(&field("delay"), 0.0, 1.0, base.delay),
            hits: js_round(num(&field("hits"), 0.0, 16.0, 0.0)),
            rot: js_round(num(&field("rot"), 0.0, 15.0, 0.0)),
            macros: clean_macros(&field("macros")),
            mute: field("mute") == Value::Bool(true),
            solo: field("solo") == Value::Bool(true),
            ..base
        });
    }
    if out.is_empty() { default_tracks() } else { out }
}

/// `cleanMacros(raw)`: finite numbers under keys that could be a macro.
fn clean_macros(raw: &Value) -> Vec<(String, f64)> {
    let Value::Object(o) = raw else { return Vec::new() };
    object_entries(o)
        .into_iter()
        .filter_map(|(k, v)| match v {
            Value::Num(n) if n.is_finite() && is_macro_key(&k) => Some((k, n)),
            _ => None,
        })
        .collect()
}

/// `Object.entries(o)`: array-index keys ascending, then the rest in insertion order.
fn object_entries(o: &Map) -> Vec<(String, Value)> {
    let index = |k: &str| k.parse::<u32>().ok().filter(|n| n.to_string() == k && *n != u32::MAX);
    let mut ints: Vec<(u32, String, Value)> =
        o.iter().filter_map(|(k, v)| index(k).map(|n| (n, k.clone(), v.clone()))).collect();
    ints.sort_by_key(|(n, _, _)| *n);
    let mut out: Vec<(String, Value)> = ints.into_iter().map(|(_, k, v)| (k, v)).collect();
    out.extend(o.iter().filter(|(k, _)| index(k).is_none()).map(|(k, v)| (k.clone(), v.clone())));
    out
}

/// `audibleTracks(tracks)`: the soloed ones if any are, else every track not muted.
pub fn audible_tracks(tracks: &[Track]) -> Vec<&Track> {
    let soloing = tracks.iter().any(|t| t.solo && !t.mute);
    tracks.iter().filter(|t| !t.mute && (!soloing || t.solo)).collect()
}

/// `soundFor(track, style)`: its own sound, or the style's choice for its role.
pub fn sound_for(track: &Track, style: &Style) -> String {
    if !track.sound.is_empty() {
        return track.sound.clone();
    }
    match track.role {
        Role::Drums => "kit".to_owned(),
        Role::Pad => {
            if style.chords == super::composer::Chords::Pad { style.sound(Part::Chords) } else { "motion-pad" }
                .to_owned()
        }
        Role::Harmony => style.sound(Part::Lead).to_owned(),
        Role::Bass => style.sound(Part::Bass).to_owned(),
        Role::Chords => style.sound(Part::Chords).to_owned(),
        Role::Lead => style.sound(Part::Lead).to_owned(),
        Role::Arp => style.sound(Part::Arp).to_owned(),
    }
}

/// Which voice of a track: one of a kit's drums, or its one instrument (`any`).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Slot {
    Drum(Part),
    Any,
}

impl Slot {
    pub fn name(self) -> &'static str {
        match self {
            Slot::Drum(p) => p.id(),
            Slot::Any => "any",
        }
    }
}

/// `voicesFor(track, style)`: the bellows voices a track needs (a drum kit is four).
pub fn voices_for(track: &Track, style: &Style) -> Vec<(Slot, String)> {
    if track.role != Role::Drums {
        return vec![(Slot::Any, sound_for(track, style))];
    }
    [Part::Kick, Part::Snare, Part::Hat, Part::Clap]
        .into_iter()
        .map(|p| (Slot::Drum(p), if track.sound.is_empty() { style.sound(p).to_owned() } else { track.sound.clone() }))
        .collect()
}

/// `trackPorts(tracks)`: one level inlet a track, named after it.
pub fn track_ports(tracks: &[Track]) -> Value {
    let count = |r: Role| tracks.iter().filter(|t| t.role == r).count();
    let mut seen: Vec<(Role, usize)> = Vec::new();
    let ports = tracks.iter().map(|t| {
        let n = match seen.iter_mut().find(|(r, _)| *r == t.role) {
            Some((_, n)) => {
                *n += 1;
                *n
            }
            None => {
                seen.push((t.role, 1));
                1
            }
        };
        let name = if count(t.role) > 1 {
            format!("{} {n}", role_info(t.role).label)
        } else {
            role_info(t.role).label.to_owned()
        };
        Value::object(Map::from_iter([
            ("id".to_owned(), Value::Str(format!("level_{}", t.id))),
            ("type".to_owned(), Value::from("number")),
            ("label".to_owned(), Value::Str(format!("{name} Level"))),
        ]))
    });
    Value::array(ports.collect())
}

/// `diatonicShift(midi, tonicPc, scale, steps)`: the note `steps` scale degrees away in the key.
pub fn diatonic_shift(midi: i32, tonic_pc: i32, scale_name: &str, steps: i32) -> i32 {
    let sc = scale(scale_name).unwrap_or(&super::composer::SCALES[0].1);
    let rel = midi - tonic_pc;
    let octave = rel.div_euclid(12);
    let pc = rel - octave * 12;
    let mut deg = 0;
    for (i, &s) in sc.iter().enumerate() {
        if s <= pc {
            deg = i as i32;
        }
    }
    let d = deg + steps;
    let o = d.div_euclid(7);
    tonic_pc + (octave + o) * 12 + sc[(d - o * 7) as usize]
}

/// `keepsNote(track, seed, bar, step, n)`: stable, so a pass repeats.
pub fn keeps_note(track: &Track, seed: &str, bar: usize, step: usize, n: usize) -> bool {
    if track.density >= 1.0 {
        return true;
    }
    if track.density <= 0.0 {
        return false;
    }
    let mut h: u32 = 2_166_136_261;
    // `for (const c of str)` walks code points; `c.charCodeAt(0)` is each one's first unit.
    for c in format!("{seed}|{}|{bar}|{step}|{n}", track.id).chars() {
        let mut units = [0u16; 2];
        let first = c.encode_utf16(&mut units)[0];
        h = (h ^ u32::from(first)).wrapping_mul(16_777_619);
    }
    f64::from(h % 10000) / 10000.0 < track.density
}
