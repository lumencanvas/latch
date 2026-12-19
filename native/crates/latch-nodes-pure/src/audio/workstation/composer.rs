//! The Bellows Workstation's composer (services/audio/workstation/composer.ts): one seed becomes a
//! whole piece, a song form with sections, a Markov chord progression per section, Markov melodies
//! from motifs that repeat and answer, Euclidean drums and bass, voice-led chords and arpeggios.
//! Pure and deterministic, as the TypeScript is: the same seed, style and cycle give the same notes.

use latch_value::number::{js_max, js_min, js_round};
use std::sync::OnceLock;

// ── Seeded randomness ──────────────────────────────────────────────────────

/// `hash(str)`, over the string's UTF-16 units.
fn hash(s: &str) -> u32 {
    let units: Vec<u16> = s.encode_utf16().collect();
    let mut h: u32 = 1_779_033_703 ^ units.len() as u32;
    for &c in &units {
        h = (h ^ u32::from(c)).wrapping_mul(3_432_918_353);
        h = h.rotate_left(13);
    }
    h = (h ^ (h >> 16)).wrapping_mul(2_246_822_507);
    h = (h ^ (h >> 13)).wrapping_mul(3_266_489_909);
    h ^ (h >> 16)
}

/// `rngFor(seed, label)`: a named mulberry32 stream.
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: &str, label: &str) -> Rng {
        Rng(hash(&format!("{seed}/{label}")))
    }

    pub fn float(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }

    /// `int(n)`: `Math.floor(next() * n)`.
    pub fn int(&mut self, n: usize) -> usize {
        (self.float() * n as f64).floor() as usize
    }

    pub fn pick<T: Copy>(&mut self, arr: &[T]) -> T {
        arr[self.int(arr.len())]
    }

    pub fn chance(&mut self, p: f64) -> bool {
        self.float() < p
    }

    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + self.float() * (hi - lo)
    }

    /// `weighted(w)`: `w` in `Object.entries` order (see [`Weights`]); entries not above 0 left out.
    fn weighted(&mut self, w: &Weights) -> i32 {
        let entries: Vec<(i32, f64)> = w.entries().into_iter().filter(|&(_, v)| v > 0.0).collect();
        let total = entries.iter().fold(0.0, |s, &(_, v)| s + v);
        let mut r = self.float() * total;
        for &(k, v) in &entries {
            r -= v;
            if r < 0.0 {
                return k;
            }
        }
        entries[entries.len() - 1].0
    }
}

/// An object of number keys to weights, as `Object.entries` walks one: the keys that are array
/// indices (0 and up) in ascending order, then the others (negative numbers) in insertion order.
#[derive(Clone, Default)]
struct Weights(Vec<(i32, f64)>);

impl Weights {
    fn of(pairs: &[(i32, f64)]) -> Weights {
        let mut w = Weights::default();
        for &(k, v) in pairs {
            w.set(k, v);
        }
        w
    }

    fn get(&self, k: i32) -> Option<f64> {
        self.0.iter().find(|(x, _)| *x == k).map(|(_, v)| *v)
    }

    fn set(&mut self, k: i32, v: f64) {
        match self.0.iter_mut().find(|(x, _)| *x == k) {
            Some(e) => e.1 = v,
            None => self.0.push((k, v)),
        }
    }

    fn entries(&self) -> Vec<(i32, f64)> {
        let mut index: Vec<(i32, f64)> = self.0.iter().copied().filter(|(k, _)| *k >= 0).collect();
        index.sort_by_key(|(k, _)| *k);
        index.extend(self.0.iter().copied().filter(|(k, _)| *k < 0));
        index
    }
}

// ── Euclidean rhythm and Markov chains ─────────────────────────────────────

/// `euclid(pulses, steps, rotation)`: Bjorklund's even spread, rotated.
pub fn euclid(pulses: f64, steps: usize, rotation: i64) -> Vec<bool> {
    let p = js_max(0.0, js_min(steps as f64, js_round(pulses)));
    let s = steps as f64;
    let out: Vec<bool> = (0..steps)
        .map(|i| {
            let i = i as f64;
            ((i * p) / s).floor() != (((i - 1.0) * p) / s).floor() || (i == 0.0 && p > 0.0)
        })
        .collect();
    let n = steps as i64;
    let r = (((rotation % n) + n) % n) as usize;
    let mut rotated = out[steps - r..].to_vec();
    rotated.extend_from_slice(&out[..steps - r]);
    rotated
}

/// `Markov`: an order-n chain over numbers; each row's next values in the order first seen.
struct Markov {
    order: usize,
    table: Vec<(Vec<i32>, Weights)>,
}

impl Markov {
    fn train(&mut self, seq: &[i32]) {
        for i in self.order..seq.len() {
            let key = &seq[i - self.order..i];
            let row = match self.table.iter().position(|(k, _)| k == key) {
                Some(r) => &mut self.table[r].1,
                None => {
                    self.table.push((key.to_vec(), Weights::default()));
                    &mut self.table.last_mut().unwrap().1
                }
            };
            let was = row.get(seq[i]).unwrap_or(0.0);
            row.set(seq[i], was + 1.0);
        }
    }

    /// `next(context, rng)`: null (no draw) when the chain never saw the context.
    fn next(&self, context: &[i32], r: &mut Rng) -> Option<i32> {
        let key = &context[context.len().saturating_sub(self.order)..];
        let (_, row) = self.table.iter().find(|(k, _)| k.as_slice() == key)?;
        Some(r.weighted(row))
    }
}

// ── Theory ─────────────────────────────────────────────────────────────────

pub const SCALES: [(&str, [i32; 7]); 8] = [
    ("major", [0, 2, 4, 5, 7, 9, 11]),
    ("minor", [0, 2, 3, 5, 7, 8, 10]),
    ("dorian", [0, 2, 3, 5, 7, 9, 10]),
    ("mixolydian", [0, 2, 4, 5, 7, 9, 10]),
    ("phrygian", [0, 1, 3, 5, 7, 8, 10]),
    ("lydian", [0, 2, 4, 6, 7, 9, 11]),
    ("harmonic minor", [0, 2, 3, 5, 7, 8, 11]),
    // Pentatonic moods harmonise in natural minor; the melody and arpeggio keep to five notes.
    ("minor pentatonic", [0, 2, 3, 5, 7, 8, 10]),
];

pub fn scale(name: &str) -> Option<&'static [i32; 7]> {
    SCALES.iter().find(|(n, _)| *n == name).map(|(_, s)| s)
}

/// `MELODY_SUBSET`.
fn melody_subset(scale: &str) -> Option<&'static [i32]> {
    (scale == "minor pentatonic").then_some(&[0, 3, 5, 7, 10])
}

pub const KEYS: [&str; 12] = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/// `degreeToMidi(scale, tonic, d)`.
pub fn degree_to_midi(scale: &[i32; 7], tonic: i32, d: i32) -> i32 {
    tonic + d.div_euclid(7) * 12 + scale[d.rem_euclid(7) as usize]
}

/// `HARMONY`: functional-harmony transitions between chord degrees.
fn harmony(from: i32) -> Option<Weights> {
    let row: &[(i32, f64)] = match from {
        0 => &[(3, 3.0), (4, 3.0), (5, 2.5), (1, 1.0), (2, 0.5)],
        1 => &[(4, 4.0), (3, 1.0), (6, 0.5)],
        2 => &[(5, 3.0), (3, 2.0)],
        3 => &[(4, 3.0), (0, 2.0), (1, 2.0), (5, 1.0)],
        4 => &[(0, 5.0), (5, 2.0), (3, 1.0)],
        5 => &[(3, 3.0), (1, 2.0), (4, 2.0), (2, 1.0)],
        6 => &[(0, 3.0), (2, 1.0)],
        _ => return None,
    };
    Some(Weights::of(row))
}

/// `MINOR_LIFT`.
fn minor_lift(from: i32) -> &'static [(i32, f64)] {
    match from {
        0 => &[(6, 2.0), (5, 1.0)],
        5 => &[(6, 2.0)],
        3 => &[(6, 1.5)],
        6 => &[(0, 2.0), (5, 1.0)],
        _ => &[],
    }
}

const ROMAN: [&str; 7] = ["I", "II", "III", "IV", "V", "VI", "VII"];

/// The melodic contour corpus the melody chain learns from (scale-degree steps).
const CONTOURS: [[i32; 8]; 10] = [
    [1, 1, 1, -1, -1, -1, 0, 1],
    [2, -1, 2, -1, -1, -1, 1, 0],
    [-1, -1, 2, 1, 1, -2, -1, 0],
    [4, -1, -1, -1, 1, -2, 0, -1],
    [0, 1, -1, 0, 2, 2, -1, -1],
    [1, -1, 1, 1, 1, -3, 1, 0],
    [-2, 1, 1, 2, -1, -1, -1, 1],
    [2, 2, -1, -2, 1, -1, -1, 0],
    [0, 0, 1, 1, -2, 0, -1, 1],
    [-1, 2, -1, -1, 3, -1, -1, -1],
];

fn melody_chain() -> &'static Markov {
    static CHAIN: OnceLock<Markov> = OnceLock::new();
    CHAIN.get_or_init(|| {
        let mut m = Markov { order: 2, table: Vec::new() };
        for c in &CONTOURS {
            let mut seq = vec![0, 0];
            seq.extend_from_slice(c);
            seq.extend_from_slice(c);
            m.train(&seq);
        }
        m
    })
}

// ── Styles ─────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Part {
    Kick,
    Snare,
    Hat,
    Clap,
    Bass,
    Chords,
    Lead,
    Arp,
}

impl Part {
    pub fn id(self) -> &'static str {
        match self {
            Part::Kick => "kick",
            Part::Snare => "snare",
            Part::Hat => "hat",
            Part::Clap => "clap",
            Part::Bass => "bass",
            Part::Chords => "chords",
            Part::Lead => "lead",
            Part::Arp => "arp",
        }
    }

    fn index(self) -> usize {
        self as usize
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Bass {
    Pulse,
    Euclid,
    Sustain,
    Octaves,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Chords {
    Pad,
    Stabs,
    Strum,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Drums {
    Four,
    Boom,
    Soft,
    Kit,
    None,
}

pub struct Style {
    pub id: &'static str,
    pub name: &'static str,
    pub bpm: [f64; 2],
    pub swing: f64,
    pub scales: &'static [&'static str],
    pub sevenths: bool,
    /// The bellows preset (or engine, for drums) of each part, in [`Part`] order.
    pub sound: [&'static str; 8],
    pub bass: Bass,
    pub chords: Chords,
    pub drums: Drums,
    pub lead_pulses: [f64; 2],
    pub kit_pulses: Option<f64>,
    pub bass_pulses: Option<f64>,
    pub arp_pulses: Option<f64>,
    /// The energy each part needs before it plays, in [`Part`] order.
    pub enter: [f64; 8],
}

impl Style {
    pub fn sound(&self, p: Part) -> &'static str {
        self.sound[p.index()]
    }

    pub fn enter(&self, p: Part) -> f64 {
        self.enter[p.index()]
    }
}

/// `ENTER_DEFAULT`, with `changes` over it.
const fn enter(changes: [Option<f64>; 8]) -> [f64; 8] {
    let base = [0.4, 0.55, 0.3, 0.7, 0.35, 0.0, 0.5, 0.75];
    let mut out = base;
    let mut i = 0;
    while i < 8 {
        if let Some(v) = changes[i] {
            out[i] = v;
        }
        i += 1;
    }
    out
}

const DRUM_KIT: [&str; 4] = ["kick", "snare", "hat", "clap"];

const fn sounds(rest: [&'static str; 4]) -> [&'static str; 8] {
    [DRUM_KIT[0], DRUM_KIT[1], DRUM_KIT[2], DRUM_KIT[3], rest[0], rest[1], rest[2], rest[3]]
}

const N: Option<f64> = None;

pub static STYLES: [Style; 12] = [
    Style {
        id: "lofi",
        name: "Lo-fi",
        bpm: [72.0, 86.0],
        swing: 0.22,
        scales: &["dorian", "minor", "major"],
        sevenths: true,
        sound: sounds(["bass-guitar", "dx-epiano", "vibraphone", "kalimba"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::Boom,
        lead_pulses: [3.0, 6.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([N; 8]),
    },
    Style {
        id: "house",
        name: "House",
        bpm: [120.0, 126.0],
        swing: 0.08,
        scales: &["minor", "dorian", "mixolydian"],
        sevenths: true,
        sound: sounds(["sub-bass", "drawbar-organ", "fm-bell-lead", "west-coast-pluck"]),
        bass: Bass::Euclid,
        chords: Chords::Stabs,
        drums: Drums::Four,
        lead_pulses: [3.0, 7.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([N, Some(0.95), N, Some(0.5), N, N, N, N]),
    },
    Style {
        id: "synthwave",
        name: "Synthwave",
        bpm: [96.0, 112.0],
        swing: 0.0,
        scales: &["minor", "dorian"],
        sevenths: false,
        sound: sounds(["acid-bass", "fat-saw-pad", "analog-lead", "west-coast-pluck"]),
        bass: Bass::Octaves,
        chords: Chords::Pad,
        drums: Drums::Boom,
        lead_pulses: [4.0, 7.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([N; 8]),
    },
    Style {
        id: "ambient",
        name: "Ambient",
        bpm: [64.0, 78.0],
        swing: 0.0,
        scales: &["lydian", "major", "dorian"],
        sevenths: true,
        sound: sounds(["sub-bass", "motion-pad", "celesta", "music-box"]),
        bass: Bass::Sustain,
        chords: Chords::Pad,
        drums: Drums::Soft,
        lead_pulses: [2.0, 4.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([Some(0.9), Some(2.0), N, Some(2.0), N, N, N, Some(0.45)]),
    },
    Style {
        id: "folk",
        name: "Folk",
        bpm: [88.0, 108.0],
        swing: 0.12,
        scales: &["major", "mixolydian", "dorian"],
        sevenths: false,
        sound: sounds(["bass-guitar", "nylon-guitar", "concert-flute", "harp"]),
        bass: Bass::Pulse,
        chords: Chords::Strum,
        drums: Drums::Soft,
        lead_pulses: [4.0, 7.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([Some(0.6), Some(2.0), N, Some(2.0), N, N, N, N]),
    },
    Style {
        id: "techno",
        name: "Techno",
        bpm: [126.0, 134.0],
        swing: 0.0,
        scales: &["minor", "phrygian"],
        sevenths: false,
        sound: sounds(["sub-bass", "motion-pad", "fm-bell-lead", "acid-bass"]),
        bass: Bass::Euclid,
        chords: Chords::Stabs,
        drums: Drums::Four,
        lead_pulses: [2.0, 5.0],
        kit_pulses: None,
        bass_pulses: None,
        arp_pulses: None,
        enter: enter([Some(0.25), Some(2.0), N, N, N, N, Some(0.7), Some(0.6)]),
    },
    // The bellows workbench's own moods: keys → lead, chime → arpeggio, pad → chords.
    Style {
        id: "ember",
        name: "Ember (bellows)",
        bpm: [76.0, 76.0],
        swing: 0.14,
        scales: &["minor"],
        sevenths: true,
        sound: sounds(["va", "formant", "pluck", "pluck"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::Kit,
        lead_pulses: [5.0, 5.0],
        kit_pulses: Some(5.0),
        bass_pulses: Some(4.0),
        arp_pulses: Some(3.0),
        enter: enter([N; 8]),
    },
    Style {
        id: "draw",
        name: "Draw (bellows)",
        bpm: [62.0, 62.0],
        swing: 0.06,
        scales: &["dorian"],
        sevenths: true,
        sound: sounds(["harmonic", "additive", "fm", "modal"]),
        bass: Bass::Sustain,
        chords: Chords::Pad,
        drums: Drums::None,
        lead_pulses: [3.0, 3.0],
        kit_pulses: None,
        bass_pulses: Some(2.0),
        arp_pulses: Some(2.0),
        enter: enter([N, N, N, N, N, N, N, Some(0.5)]),
    },
    Style {
        id: "temper",
        name: "Temper (bellows)",
        bpm: [112.0, 112.0],
        swing: 0.08,
        scales: &["dorian"],
        sevenths: false,
        sound: sounds(["va", "formant", "fm", "pluck"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::Kit,
        lead_pulses: [6.0, 6.0],
        kit_pulses: Some(9.0),
        bass_pulses: Some(7.0),
        arp_pulses: Some(4.0),
        enter: enter([N; 8]),
    },
    Style {
        id: "billow",
        name: "Billow (bellows)",
        bpm: [88.0, 88.0],
        swing: 0.12,
        scales: &["lydian"],
        sevenths: true,
        sound: sounds(["va", "additive", "pluck", "westcoast"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::Kit,
        lead_pulses: [5.0, 5.0],
        kit_pulses: Some(6.0),
        bass_pulses: Some(4.0),
        arp_pulses: Some(5.0),
        enter: enter([N; 8]),
    },
    Style {
        id: "quench",
        name: "Quench (bellows)",
        bpm: [70.0, 70.0],
        swing: 0.04,
        scales: &["harmonic minor"],
        sevenths: false,
        sound: sounds(["fm", "formant", "fm", "modal"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::None,
        lead_pulses: [4.0, 4.0],
        kit_pulses: None,
        bass_pulses: Some(3.0),
        arp_pulses: Some(3.0),
        enter: enter([N, N, N, N, N, N, N, Some(0.5)]),
    },
    Style {
        id: "strike",
        name: "Strike (bellows)",
        bpm: [126.0, 126.0],
        swing: 0.16,
        scales: &["minor pentatonic"],
        sevenths: false,
        sound: sounds(["va", "formant", "pluck", "pluck"]),
        bass: Bass::Euclid,
        chords: Chords::Pad,
        drums: Drums::Kit,
        lead_pulses: [7.0, 7.0],
        kit_pulses: Some(11.0),
        bass_pulses: Some(6.0),
        arp_pulses: Some(5.0),
        enter: enter([Some(0.25), N, N, N, N, N, N, N]),
    },
];

/// `styleOf(id)`: Lo-fi for an id no style has.
pub fn style_of(id: &str) -> &'static Style {
    STYLES.iter().find(|s| s.id == id).unwrap_or(&STYLES[0])
}

// ── The piece ──────────────────────────────────────────────────────────────

#[derive(Clone, Debug)]
pub struct NoteEvent {
    pub part: Part,
    /// 16th-note step within the bar, 0..15.
    pub step: usize,
    pub midi: i32,
    pub vel: f64,
    /// Length in 16ths.
    pub len: i32,
}

#[derive(Clone, Debug)]
pub struct Chord {
    pub degree: i32,
    pub name: String,
    pub midi: Vec<i32>,
}

#[derive(Clone, Debug)]
pub struct Bar {
    pub section: &'static str,
    pub index: usize,
    pub energy: f64,
    pub chord: Chord,
    pub events: Vec<NoteEvent>,
}

#[derive(Clone, Debug)]
pub struct Piece {
    pub seed: String,
    pub style: &'static str,
    pub key: String,
    pub scale: String,
    pub bpm: f64,
    pub swing: f64,
    pub bars: Vec<Bar>,
}

/// `ComposeOptions`: a style id, a key and a scale ('auto' or a name), a tempo (0: the style's).
#[derive(Clone, Debug, PartialEq)]
pub struct Options {
    pub style: String,
    pub key: String,
    pub scale: String,
    pub bpm: f64,
}

type Form = [(&'static str, usize, f64); 7];

const FORMS: [Form; 3] = [
    [
        ("intro", 4, 0.3),
        ("A", 8, 0.6),
        ("B", 8, 0.85),
        ("A", 8, 0.65),
        ("break", 4, 0.35),
        ("B", 8, 1.0),
        ("outro", 4, 0.4),
    ],
    [("intro", 4, 0.35), ("A", 8, 0.55), ("A", 8, 0.7), ("B", 8, 0.9), ("break", 4, 0.3), ("B", 8, 1.0), ("A", 4, 0.5)],
    [
        ("intro", 8, 0.3),
        ("A", 8, 0.65),
        ("B", 8, 0.95),
        ("break", 4, 0.4),
        ("A", 8, 0.75),
        ("B", 8, 1.0),
        ("outro", 4, 0.35),
    ],
];

struct Plan {
    style: &'static Style,
    key: String,
    scale: &'static str,
    bpm: f64,
    form: &'static Form,
}

/// `plan(seed, opts)`: style, key, mode, tempo and form from the seed. A draw is made only for
/// what the options leave to it.
fn plan(seed: &str, opts: &Options) -> Plan {
    let mut r = Rng::new(seed, "plan");
    let style = style_of(&opts.style);
    let key = if !opts.key.is_empty() && opts.key != "auto" && KEYS.contains(&opts.key.as_str()) {
        opts.key.clone()
    } else {
        r.pick(&KEYS).to_owned()
    };
    // `SCALES[opts.scale]` is an object's lookup, so a name of `Object.prototype`'s ("toString")
    // passes there and breaks the song; only Scale's own options can reach it (it isn't an inlet),
    // so here it's a name that isn't a scale.
    let scale = match SCALES.iter().find(|(n, _)| *n == opts.scale) {
        Some((n, _)) if opts.scale != "auto" => n,
        _ => r.pick(style.scales),
    };
    let bpm = if opts.bpm > 0.0 { opts.bpm } else { js_round(r.range(style.bpm[0], style.bpm[1])) };
    let form = &FORMS[r.int(FORMS.len())];
    Plan { style, key, scale, bpm, form }
}

fn progression(r: &mut Rng, minorish: bool, start: i32, length: usize) -> Vec<i32> {
    let weights = |from: i32| {
        let mut w = harmony(from).unwrap_or_default();
        if minorish {
            for &(k, v) in minor_lift(from) {
                w.set(k, w.get(k).unwrap_or(0.0) + v);
            }
        }
        w
    };
    let mut out = vec![start];
    while out.len() < length - 1 {
        let last = out[out.len() - 1];
        let mut d = r.weighted(&weights(last));
        if d == last {
            d = (d + 3) % 7;
        }
        out.push(d);
    }
    // Turn back toward the start: end on a chord that leads home.
    let lead = weights(out[out.len() - 1]);
    let mut to_home = Weights::default();
    for (k, v) in lead.entries() {
        let back = harmony(k).and_then(|h| h.get(start)).unwrap_or(0.2);
        to_home.set(k, v * back + 0.01);
    }
    out.push(if length > 1 { r.weighted(&to_home) } else { start });
    out
}

fn chord_tones(scale: &[i32; 7], tonic: i32, degree: i32, sevenths: bool) -> Vec<i32> {
    let ds: &[i32] = if sevenths { &[0, 2, 4, 6] } else { &[0, 2, 4] };
    ds.iter().map(|x| degree_to_midi(scale, tonic, degree + x)).collect()
}

/// `voiceLead(tones, prev)`: the inversion (moved by octaves into 52..76) nearest the last voicing.
fn voice_lead(tones: &[i32], prev: Option<&[i32]>) -> Vec<i32> {
    let fit = |mut m: i32| {
        while m < 52 {
            m += 12;
        }
        while m > 76 {
            m -= 12;
        }
        m
    };
    let mut base: Vec<i32> = tones.iter().map(|&m| fit(m)).collect();
    base.sort_unstable();
    let Some(prev) = prev else { return base };
    let mut best = base.clone();
    let mut cost = f64::INFINITY;
    for rot in 0..base.len() {
        let mut v: Vec<i32> = base
            .iter()
            .enumerate()
            .map(|(i, &m)| if i < rot { m + 12 } else { m })
            .map(|m| if m > 79 { m - 12 } else { m })
            .collect();
        v.sort_unstable();
        let c: i32 =
            v.iter().enumerate().map(|(i, &m)| (m - prev.get(i).copied().unwrap_or(prev[prev.len() - 1])).abs()).sum();
        if f64::from(c) < cost {
            cost = f64::from(c);
            best = v;
        }
    }
    best
}

/// `snapTo(midi, tonic, subset)`: the nearest note whose pitch class is in `subset`, ties down.
fn snap_to(midi: i32, tonic: i32, subset: &[i32]) -> i32 {
    for d in 0..6 {
        if subset.contains(&(midi - d - tonic).rem_euclid(12)) {
            return midi - d;
        }
        if subset.contains(&(midi + d - tonic).rem_euclid(12)) {
            return midi + d;
        }
    }
    midi
}

/// `chordName(tones, degree)`: upper case major, lower case minor, ° diminished.
fn chord_name(tones: &[i32], degree: i32) -> String {
    let third = tones[1] - tones[0];
    let fifth = tones[2] - tones[0];
    let roman = ROMAN[degree as usize];
    if third == 4 {
        roman.to_owned()
    } else if fifth == 6 {
        format!("{}°", roman.to_lowercase())
    } else {
        roman.to_lowercase()
    }
}

#[derive(Clone)]
struct Motif {
    steps: Vec<usize>,
    degrees: Vec<i32>,
}

/// `motif(r, style, startDegree, chordDegree)`: Euclidean rhythm, Markov contour, strong beats on
/// chord tones.
fn motif(r: &mut Rng, style: &Style, start_degree: i32, chord_degree: i32) -> Motif {
    let p = js_round(r.range(style.lead_pulses[0], style.lead_pulses[1] + 0.99));
    let rot = r.int(4) as i64 * 2;
    let steps: Vec<usize> = euclid(p, 16, rot).iter().enumerate().filter(|(_, v)| **v).map(|(i, _)| i).collect();
    let mut degrees = Vec::with_capacity(steps.len());
    let mut ctx = vec![0, 0];
    let mut d = start_degree;
    for &s in &steps {
        let step = match melody_chain().next(&ctx, r) {
            Some(x) => x,
            None => r.pick(&[-1, 1, 0, 2, -2]),
        };
        ctx.push(step);
        d += step;
        if d > 9 {
            d -= 3; // stay in a singable range around the tonic
        }
        if d < -3 {
            d += 3;
        }
        if s % 8 == 0 {
            d = nearest_chord_tone(d, chord_degree);
        }
        degrees.push(d);
    }
    Motif { steps, degrees }
}

fn nearest_chord_tone(d: i32, chord_degree: i32) -> i32 {
    let mut best = d;
    let mut dist = i32::MAX;
    for c in d - 3..=d + 3 {
        let rel = (c - chord_degree).rem_euclid(7);
        if (rel == 0 || rel == 2 || rel == 4) && (c - d).abs() < dist {
            dist = (c - d).abs();
            best = c;
        }
    }
    best
}

/// `refit(m, chordDegree, shift)`: same rhythm and shape, strong beats snapped to the chord.
fn refit(m: &Motif, chord_degree: i32, shift: i32) -> Motif {
    let degrees = m
        .degrees
        .iter()
        .enumerate()
        .map(
            |(i, &d)| {
                if m.steps[i].is_multiple_of(8) { nearest_chord_tone(d + shift, chord_degree) } else { d + shift }
            },
        )
        .collect();
    Motif { steps: m.steps.clone(), degrees }
}

struct Section {
    name: &'static str,
    prog: Vec<i32>,
    motif_a: Motif,
    motif_b: Motif,
    groove: Rng,
}

/// `compose(seed, opts, cycle)`: one pass through the song form; `cycle` varies the details while
/// the seed keeps the song.
pub fn compose(seed: &str, opts: &Options, cycle: u32) -> Piece {
    let Plan { style, key, scale: scale_name, bpm, form } = plan(seed, opts);
    let sc = scale(scale_name).expect("plan picks a scale");
    let minorish = sc[2] == 3;
    let tonic = 60 + KEYS.iter().position(|k| *k == key).expect("plan picks a key") as i32;
    let lead_tonic = tonic + if tonic < 66 { 12 } else { 0 };
    let mut vary = Rng::new(seed, &format!("cycle:{cycle}"));
    let subset = melody_subset(scale_name);

    let mut sections: Vec<Section> = Vec::new();
    let mut section_of = |name: &'static str| -> usize {
        if let Some(i) = sections.iter().position(|s| s.name == name) {
            return i;
        }
        let mut r = Rng::new(seed, &format!("section:{name}"));
        let start = match name {
            "B" => r.pick(if minorish { &[5, 3, 6] } else { &[3, 5, 4] }),
            "break" => r.pick(&[5, 3]),
            _ => 0,
        };
        let prog = progression(&mut r, minorish, start, 4);
        let a_start = r.pick(&[2, 4, 7]);
        let motif_a = motif(&mut r, style, a_start, prog[0]);
        let b_start = r.pick(&[4, 7, 9]);
        let motif_b = motif(&mut r, style, b_start, prog[1]);
        sections.push(Section { name, prog, motif_a, motif_b, groove: Rng::new(seed, &format!("groove:{name}")) });
        sections.len() - 1
    };

    let mut g = Rng::new(seed, "groove");
    let kick_rot = g.int(3) as i64;
    let hat_pulses = match style.kit_pulses {
        Some(p) => p,
        None => 5.0 + g.int(6) as f64,
    };
    let hat_rot = g.int(4) as i64;
    let bass_pulses = match style.bass_pulses {
        Some(p) => p,
        None => 3.0 + g.int(3) as f64,
    };
    let bass_rot = g.int(3) as i64;
    let stab_rot = 1 + g.int(3) as i64;

    let mut bars = Vec::new();
    let mut prev_voicing: Option<Vec<i32>> = None;
    let mut secs: Vec<usize> = Vec::new();
    for &(name, _, _) in form {
        secs.push(section_of(name));
    }
    for (fi, &(name, length, energy)) in form.iter().enumerate() {
        let si = secs[fi];
        for i in 0..length {
            let degree = sections[si].prog[i % sections[si].prog.len()];
            let next_degree = sections[si].prog[(i + 1) % sections[si].prog.len()];
            let tones = chord_tones(sc, tonic, degree, style.sevenths);
            let voicing = voice_lead(&tones, prev_voicing.as_deref());
            prev_voicing = Some(voicing.clone());
            let root = degree_to_midi(sc, tonic - 24, degree);
            let fifth = degree_to_midi(sc, tonic - 24, degree + 4);
            let mut events: Vec<NoteEvent> = Vec::new();
            let mut add = |part: Part, step: usize, midi: i32, vel: f64, len: i32| {
                let midi = match subset {
                    Some(sub) if part == Part::Lead || part == Part::Arp => snap_to(midi, tonic, sub),
                    _ => midi,
                };
                events.push(NoteEvent { part, step, midi, vel: js_max(0.05, js_min(1.0, vel)), len });
            };
            let last_of_section = i == length - 1;
            let fill = last_of_section && energy > 0.5 && vary.chance(0.7);

            // Drums
            match style.drums {
                Drums::Four => {
                    for s in [0, 4, 8, 12] {
                        add(Part::Kick, s, 36, if s == 0 { 1.0 } else { 0.9 }, 1);
                    }
                    for s in [4, 12] {
                        add(Part::Clap, s, 39, 0.85, 1);
                    }
                    for (s, v) in euclid(hat_pulses, 16, hat_rot).into_iter().enumerate() {
                        if v {
                            add(Part::Hat, s, 42, if s % 4 == 2 { 0.8 } else { 0.45 }, 1);
                        }
                    }
                    for s in [2, 6, 10, 14] {
                        add(Part::Hat, s, 42, 0.7, 1);
                    }
                }
                Drums::Boom => {
                    for (s, v) in euclid(3.0, 16, kick_rot).into_iter().enumerate() {
                        if v {
                            add(Part::Kick, s, 36, 0.9, 1);
                        }
                    }
                    add(Part::Kick, 0, 36, 1.0, 1);
                    for s in [4, 12] {
                        add(Part::Snare, s, 38, 0.9, 1);
                    }
                    for (s, v) in euclid(2.0, 16, 3).into_iter().enumerate() {
                        if v && s != 4 && s != 12 {
                            add(Part::Snare, s, 38, 0.25, 1);
                        }
                    }
                    for s in (0..16).step_by(2) {
                        add(Part::Hat, s, 42, if s % 4 == 0 { 0.65 } else { 0.4 }, 1);
                    }
                    add(Part::Clap, 12, 39, 0.6, 1);
                }
                Drums::Kit => {
                    // One Euclidean density drives kick, backbeat and hats together.
                    for (s, v) in euclid(js_round(hat_pulses / 3.0).max(2.0), 16, kick_rot).into_iter().enumerate() {
                        if v {
                            add(Part::Kick, s, 36, if s == 0 { 1.0 } else { 0.85 }, 1);
                        }
                    }
                    add(Part::Kick, 0, 36, 1.0, 1);
                    let backbeat: &[usize] = if hat_pulses >= 6.0 { &[4, 12] } else { &[12] };
                    for &s in backbeat {
                        add(Part::Snare, s, 38, 0.85, 1);
                    }
                    for (s, v) in euclid(hat_pulses, 16, hat_rot).into_iter().enumerate() {
                        if v {
                            add(Part::Hat, s, 42, if s % 4 == 0 { 0.7 } else { 0.42 }, 1);
                        }
                    }
                }
                Drums::Soft => {
                    add(Part::Kick, 0, 36, 0.6, 1);
                    if sections[si].groove.chance(0.5) {
                        add(Part::Kick, 10, 36, 0.45, 1);
                    }
                    for (s, v) in euclid(3.0 + hat_pulses % 3.0, 16, hat_rot).into_iter().enumerate() {
                        if v {
                            add(Part::Hat, s, 42, 0.3 + vary.float() * 0.15, 1);
                        }
                    }
                }
                Drums::None => {}
            }
            if fill && style.drums != Drums::None && style.drums != Drums::Soft {
                let pulses = 5.0 + vary.int(4) as f64;
                for (k, v) in euclid(pulses, 8, 0).into_iter().enumerate() {
                    if v {
                        add(Part::Snare, 8 + k, 38, 0.4 + k as f64 * 0.07, 1);
                    }
                }
            }

            // Bass
            match style.bass {
                Bass::Sustain => add(Part::Bass, 0, root, 0.8, 16),
                Bass::Pulse => {
                    for s in [0, 4, 8, 12] {
                        add(Part::Bass, s, if s == 8 { fifth } else { root }, if s == 0 { 0.9 } else { 0.7 }, 3);
                    }
                }
                Bass::Octaves => {
                    for s in (0..16).step_by(2) {
                        add(Part::Bass, s, if s % 4 == 2 { root + 12 } else { root }, 0.75, 1);
                    }
                }
                Bass::Euclid => {
                    add(Part::Bass, 0, root, 0.95, 3);
                    for (s, v) in euclid(bass_pulses, 16, bass_rot).into_iter().enumerate() {
                        if v && s > 1 {
                            let m = if vary.chance(0.25) { fifth } else { root };
                            add(Part::Bass, s, m, 0.7, 2);
                        }
                    }
                }
            }
            if energy > 0.6 && style.bass != Bass::Sustain && degree != next_degree {
                let target = degree_to_midi(sc, tonic - 24, next_degree);
                add(Part::Bass, 14, target + if target > root { -1 } else { 1 }, 0.6, 2);
            }

            // Chords
            match style.chords {
                Chords::Pad => {
                    for &m in &voicing {
                        add(Part::Chords, 0, m, 0.55, 16);
                    }
                }
                Chords::Stabs => {
                    for (k, v) in euclid(3.0, 8, stab_rot).into_iter().enumerate() {
                        if v {
                            for &m in &voicing {
                                add(Part::Chords, k * 2, m, 0.6, 1);
                            }
                        }
                    }
                }
                Chords::Strum => {
                    for s in [0, 4, 8, 12] {
                        for (j, &m) in voicing.iter().enumerate() {
                            add(Part::Chords, s, m, (if s == 0 { 0.6 } else { 0.45 }) - j as f64 * 0.03, 4);
                        }
                    }
                }
            }

            // Arpeggio: chord tones climbing over two octaves in 16ths, gated by a Euclidean pattern.
            let arp_tones: Vec<i32> = voicing.iter().copied().chain(voicing.iter().map(|m| m + 12)).collect();
            let arp_pulses = match style.arp_pulses {
                Some(p) if p != 0.0 => p * 2.0,
                _ => 10.0 + hat_pulses % 5.0,
            };
            for (s, v) in euclid(arp_pulses, 16, 0).into_iter().enumerate() {
                if v {
                    add(Part::Arp, s, arp_tones[s % arp_tones.len()], 0.4 + if s % 4 == 0 { 0.15 } else { 0.0 }, 1);
                }
            }

            // Lead: phrases of motifs: A, A refitted, B (an answer), A again ending home.
            if name == "A" || name == "B" || (name == "outro" && i < 2) {
                let phrase_pos = i % 4;
                let sec = &sections[si];
                let m = match phrase_pos {
                    0 => refit(&sec.motif_a, degree, 0),
                    1 => {
                        let shift = vary.pick(&[0, 0, 1, -1]);
                        refit(&sec.motif_a, degree, shift)
                    }
                    2 => refit(&sec.motif_b, degree, 0),
                    _ => {
                        if vary.chance(0.5) {
                            refit(&sec.motif_a, degree, 0)
                        } else {
                            let from = sec.motif_a.degrees.first().copied().unwrap_or(2);
                            motif(&mut vary, style, from, degree)
                        }
                    }
                };
                let last = m.steps.len().wrapping_sub(1);
                for (k, &s) in m.steps.iter().enumerate() {
                    let until = m.steps.get(k + 1).copied().unwrap_or(16) as i32 - s as i32;
                    let mut d = m.degrees[k];
                    let ending = phrase_pos == 3 && k == last;
                    // The phrase's last note resolves to a chord tone and rings.
                    if ending {
                        d = nearest_chord_tone(d, degree);
                    }
                    let midi = degree_to_midi(sc, lead_tonic, d);
                    let vel = (if s % 4 == 0 { 0.8 } else { 0.62 }) + vary.float() * 0.08;
                    add(Part::Lead, s, midi, vel, until.min(if ending { 8 } else { 4 }));
                }
            }

            bars.push(Bar {
                section: name,
                index: i,
                energy,
                chord: Chord { degree, name: chord_name(&tones, degree), midi: voicing },
                events,
            });
        }
    }
    Piece { seed: seed.to_owned(), style: style.id, key, scale: scale_name.to_owned(), bpm, swing: style.swing, bars }
}
