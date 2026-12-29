//! The voice nodes' melodies (registry/audio/bellows-singer/voiceNodeShared.ts): a typed or wired
//! melody read into notes, looped to fit the words, or made up for them.

use latch_value::Value;
use latch_value::number::{is_js_space, js_min, js_round, to_number};
use latch_voice::js::{split_runs, trim};

/// A `NoteValue`: a frequency, a MIDI note or a note's name (the last two through the kernel's
/// tuning).
#[derive(Clone, Debug, PartialEq)]
pub enum Pitch {
    Hz(f64),
    Midi(f64),
    Name(String),
}

/// A `SingNote`: a pitch, or a rest (`None`), for so many seconds.
#[derive(Clone, Debug, PartialEq)]
pub struct SingNote {
    pub note: Option<Pitch>,
    pub seconds: f64,
    pub vel: Option<f64>,
}

/// voiceNodeShared.ts's `clamp`: NaN passes through.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `num(v, fallback)`: a finite number, or `fallback`.
fn num(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Num(n) if n.is_finite() => *n,
        _ => fallback,
    }
}

/// `NOTE_NAME`: `/^[A-Ga-g](#|b)?-?\d$/`.
fn is_note_name(t: &str) -> bool {
    let mut c = t.chars().peekable();
    if !c.next().is_some_and(|l| matches!(l.to_ascii_uppercase(), 'A'..='G')) {
        return false;
    }
    c.next_if(|&x| x == '#' || x == 'b');
    c.next_if_eq(&'-');
    c.next().is_some_and(|d| d.is_ascii_digit()) && c.next().is_none()
}

/// `REST`.
const REST: &[&str] = &["r", "R", "-", "_", ".", "rest"];

/// `pitchOf(v)`: `Some(None)` a rest, `None` dropped.
fn pitch_of(v: &Value) -> Option<Option<Pitch>> {
    let midi =
        |n: f64| if n.is_finite() && n >= 0.0 { Some(Pitch::Midi(clamp(js_round(n), 0.0, 127.0))) } else { None };
    match v {
        Value::Null => Some(None),
        Value::Num(n) => Some(midi(*n)),
        Value::Str(s) => {
            let t = trim(s);
            if REST.contains(&t) {
                return Some(None);
            }
            if is_note_name(t) {
                let mut cs = t.chars();
                let first = cs.next().expect("a letter").to_ascii_uppercase();
                return Some(Some(Pitch::Name(format!("{first}{}", cs.as_str()))));
            }
            let n = to_number(&Value::from(t));
            (!t.is_empty() && n.is_finite()).then(|| midi(n))
        }
        _ => None,
    }
}

/// `typeof v === 'object'` for a truthy `v`: an array, an object, typed bytes or a host object
/// (not a function).
fn is_object(v: &Value) -> bool {
    match v {
        Value::Array(_) | Value::Object(_) | Value::Bytes(_) | Value::F32(_) => true,
        Value::Opaque(name) => name != "Function",
        _ => false,
    }
}

/// `parseMelody(raw, beatsPerNote, bpm)`: a list (of pitches, or `{ note, beats }`), one pitch, or
/// text (`C4 E4:2 - 67`, `:2` for two beats, `-` a rest), each note `beatsPerNote` long unless it
/// says.
pub fn parse_melody(raw: &Value, beats_per_note: f64, bpm: f64) -> Vec<SingNote> {
    let sec_per_beat = 60.0 / clamp(if bpm.is_finite() { bpm } else { 100.0 }, 20.0, 400.0);
    let def_beats = clamp(if beats_per_note.is_finite() { beats_per_note } else { 1.0 }, 1.0 / 16.0, 16.0);
    let mut notes = Vec::new();
    let mut push = |p: Option<Option<Pitch>>, beats: f64| {
        if let Some(note) = p {
            notes.push(SingNote { note, seconds: clamp(beats, 1.0 / 32.0, 32.0) * sec_per_beat, vel: None });
        }
    };
    match raw {
        Value::Array(items) => {
            for item in items.iter() {
                if is_object(item) {
                    let note = latch_value::object::get(item, "note");
                    let note = if note.is_nullish() { Value::Null } else { note.into_owned() };
                    push(pitch_of(&note), num(&latch_value::object::get(item, "beats"), def_beats));
                } else {
                    push(pitch_of(item), def_beats);
                }
            }
        }
        Value::Num(_) => push(pitch_of(raw), def_beats),
        Value::Str(s) => {
            for tok in split_runs(s, |c| is_js_space(c) || c == ',') {
                if tok.is_empty() {
                    continue;
                }
                let mut parts = tok.split(':');
                let p = parts.next().unwrap_or_default();
                let beats = match parts.next() {
                    Some(b) if !b.is_empty() && to_number(&Value::from(b)).is_finite() => to_number(&Value::from(b)),
                    _ => def_beats,
                };
                push(pitch_of(&Value::from(p)), beats);
            }
        }
        _ => {}
    }
    notes
}

/// `loopNotesToFit(notes, syllables)`: the melody again from its start until every syllable has a
/// pitched note (rests kept where they fall).
pub fn loop_notes_to_fit(notes: &[SingNote], syllables: usize) -> Vec<SingNote> {
    let have = notes.iter().filter(|n| n.note.is_some()).count();
    if have == 0 || have >= syllables {
        return notes.to_vec();
    }
    let mut out = Vec::new();
    let mut count = 0;
    let mut i = 0;
    while count < syllables && i < syllables * 4 + notes.len() {
        let n = &notes[i % notes.len()];
        out.push(n.clone());
        if n.note.is_some() {
            count += 1;
        }
        i += 1;
    }
    out
}

/// `IMPROV_SCALES`.
const IMPROV_SCALES: &[(&str, &[f64])] = &[
    ("major", &[0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0]),
    ("minor", &[0.0, 2.0, 3.0, 5.0, 7.0, 8.0, 10.0]),
    ("major pentatonic", &[0.0, 2.0, 4.0, 7.0, 9.0]),
    ("minor pentatonic", &[0.0, 3.0, 5.0, 7.0, 10.0]),
    ("dorian", &[0.0, 2.0, 3.0, 5.0, 7.0, 9.0, 10.0]),
    ("blues", &[0.0, 3.0, 5.0, 6.0, 7.0, 10.0]),
];

/// `seededRng(text)`: FNV-1a over the UTF-16 units, then xorshift32, in [0, 1).
fn seeded_rng(text: &str) -> impl FnMut() -> f64 {
    let mut h: u32 = 2_166_136_261;
    for u in text.encode_utf16() {
        h = (h ^ u32::from(u)).wrapping_mul(16_777_619);
    }
    move || {
        h ^= h << 13;
        h ^= h >> 17;
        h ^= h << 5;
        f64::from(h) / 4_294_967_296.0
    }
}

/// A syllable as the improviser sees it (`SyllableShape`).
pub struct SyllableShape {
    pub stress: f64,
    pub word_end: bool,
    pub phrase_end: bool,
}

/// `improviseMelody(syls, { root, scale, bpm, beat, seed })`: a tune for any words, phrase by
/// phrase (an arc up and home, stressed syllables a step higher and a beat long, each phrase
/// ending on the fifth or the root), the same for the same words.
pub fn improvise_melody(
    syls: &[SyllableShape],
    root: f64,
    scale: &str,
    bpm: f64,
    beat: f64,
    seed: &str,
) -> Vec<SingNote> {
    let scale = IMPROV_SCALES.iter().find(|(id, _)| *id == scale).unwrap_or(&IMPROV_SCALES[0]).1;
    let len_s = scale.len() as f64;
    let sec_per_beat = 60.0 / clamp(bpm, 20.0, 400.0);
    let beat = clamp(beat, 1.0 / 8.0, 4.0);
    let mut rnd = seeded_rng(seed);
    let to_midi = |deg: f64| {
        let oct = (deg / len_s).floor();
        let i = ((deg % len_s) + len_s) % len_s;
        clamp(root + oct * 12.0 + scale[i as usize], 36.0, 96.0)
    };
    let fifth = scale.iter().position(|&x| x == 7.0).map_or((len_s / 2.0).floor(), |i| i as f64);
    let mut out = Vec::new();
    let (mut start, mut deg, mut phrase_no) = (0usize, 0.0f64, 0u32);
    for i in 0..syls.len() {
        let end_here = syls[i].phrase_end || i == syls.len() - 1 || i - start >= 11;
        if !end_here {
            continue;
        }
        let len = i - start + 1;
        let peak = len_s - 1.0 + js_round(rnd() * 3.0);
        let last_line = i == syls.len() - 1;
        for k in 0..len {
            let s = &syls[start + k];
            let t = if len == 1 { 1.0 } else { k as f64 / (len - 1) as f64 };
            let arc = latch_value::math::sin(std::f64::consts::PI * js_min(1.0, t * 1.15));
            let mut target = js_round(arc * peak * 0.75);
            if s.stress > 0.0 {
                target += 1.0;
            }
            let step = clamp(target - deg, -2.0, 3.0);
            deg += if step == 0.0 && rnd() < 0.3 { if rnd() < 0.5 { 1.0 } else { -1.0 } } else { step };
            let is_end = k == len - 1;
            if is_end {
                deg = if last_line || phrase_no % 2 == 1 { 0.0 } else { fifth };
            }
            let mut beats = if s.stress > 0.0 { beat } else { beat / 2.0 };
            if s.word_end && !is_end && rnd() < 0.25 {
                beats *= 1.5;
            }
            if is_end {
                beats = beat * 2.0;
            }
            out.push(SingNote { note: Some(Pitch::Midi(to_midi(deg))), seconds: beats * sec_per_beat, vel: None });
        }
        start = i + 1;
        phrase_no += 1;
    }
    out
}
