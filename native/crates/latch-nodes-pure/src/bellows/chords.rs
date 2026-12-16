//! `theory/chords.ts`: chord types, building and naming chords, detecting one from pitch classes,
//! the diatonic triads of a scale, and Roman numerals.

use super::notes::{mod12, pitch_class_name};
use super::scales::Scale;
use super::{Entry, error, includes, lookup};
use latch_core::NodeError;
use latch_value::number::number_to_string;

/// `CHORD_TYPES`, in `Object.keys` order, which is what `detectChord` and `stackType` walk: the
/// keys that are array indices ('6', '7', '9', '11', '13') come first, ascending, then the others
/// in the order the source writes them. The order breaks `detectChord`'s ties.
pub const CHORD_TYPES: &[(&str, &[f64])] = &[
    ("6", &[0.0, 4.0, 7.0, 9.0]),
    ("7", &[0.0, 4.0, 7.0, 10.0]),
    ("9", &[0.0, 4.0, 7.0, 10.0, 14.0]),
    ("11", &[0.0, 4.0, 7.0, 10.0, 14.0, 17.0]),
    ("13", &[0.0, 4.0, 7.0, 10.0, 14.0, 21.0]),
    ("maj", &[0.0, 4.0, 7.0]),
    ("min", &[0.0, 3.0, 7.0]),
    ("maj7", &[0.0, 4.0, 7.0, 11.0]),
    ("m7", &[0.0, 3.0, 7.0, 10.0]),
    ("dim", &[0.0, 3.0, 6.0]),
    ("aug", &[0.0, 4.0, 8.0]),
    ("sus2", &[0.0, 2.0, 7.0]),
    ("sus4", &[0.0, 5.0, 7.0]),
    ("dim7", &[0.0, 3.0, 6.0, 9.0]),
    ("m7b5", &[0.0, 3.0, 6.0, 10.0]),
    ("mMaj7", &[0.0, 3.0, 7.0, 11.0]),
    ("m6", &[0.0, 3.0, 7.0, 9.0]),
    ("add9", &[0.0, 4.0, 7.0, 14.0]),
    ("maj9", &[0.0, 4.0, 7.0, 11.0, 14.0]),
    ("m9", &[0.0, 3.0, 7.0, 10.0, 14.0]),
    ("7b9", &[0.0, 4.0, 7.0, 10.0, 13.0]),
    ("7#9", &[0.0, 4.0, 7.0, 10.0, 15.0]),
    ("7#11", &[0.0, 4.0, 7.0, 10.0, 18.0]),
    ("aug7", &[0.0, 4.0, 8.0, 10.0]),
    ("maj7#5", &[0.0, 4.0, 8.0, 11.0]),
];

/// A chord: its root pitch class, its type's name ('?' for a stack no type matches) and its
/// intervals above the root.
#[derive(Clone, Debug, PartialEq)]
pub struct Chord {
    pub root: f64,
    pub kind: String,
    pub intervals: Vec<f64>,
}

impl Chord {
    /// `chord.midi(octave)`: the notes above the root in that octave.
    pub fn midi(&self, octave: f64) -> Vec<f64> {
        let base = (octave + 1.0) * 12.0 + self.root;
        self.intervals.iter().map(|iv| base + iv).collect()
    }
}

/// `chord(root, type).midi(octave)`'s first half, `type` being the property key. A type inherited
/// from `Object.prototype` gets past `chord`'s check and fails in `midi`, mapping it: the Chord
/// node, the only caller with a type of its own choosing, calls `midi` straight after.
pub fn chord(root: f64, kind: &str) -> Result<Chord, NodeError> {
    match lookup(CHORD_TYPES, kind) {
        Entry::Own(iv) => Ok(Chord { root: mod12(root), kind: kind.to_owned(), intervals: iv.to_vec() }),
        Entry::Inherited => Err(error("e.map is not a function")),
        Entry::Missing => Err(error(format!("unknown chord type: {kind}"))),
    }
}

/// `typeSuffix`.
fn type_suffix(kind: &str) -> &str {
    match kind {
        "maj" => "",
        "min" => "m",
        other => other,
    }
}

/// `chordName`: 'C', 'F#m', 'Bbmaj7'. A fractional root has no name: 'undefined'.
pub fn chord_name(ch: &Chord, flats: bool) -> String {
    format!("{}{}", pitch_class_name(ch.root, flats).unwrap_or("undefined"), type_suffix(&ch.kind))
}

/// `detectChord`: the type whose pitch classes are exactly these, preferring the first one given
/// (the bass) as the root, then the earlier type. `None` when nothing matches.
pub fn detect_chord(pitch_classes: &[f64]) -> Option<Chord> {
    let mut pcs: Vec<f64> = Vec::new();
    for &p in pitch_classes {
        let pc = mod12(p);
        if !includes(&pcs, pc) {
            pcs.push(pc);
        }
    }
    let mut best: Option<(f64, usize)> = None;
    let mut best_score = f64::INFINITY;
    for &root in &pcs {
        for (t, (_, intervals)) in CHORD_TYPES.iter().enumerate() {
            if intervals.len() != pcs.len() || !intervals.iter().all(|iv| includes(&pcs, mod12(root + iv))) {
                continue;
            }
            let score = if root == pcs[0] { 0.0 } else { 100.0 } + t as f64;
            if score < best_score {
                best_score = score;
                best = Some((root, t));
            }
        }
    }
    best.map(|(root, t)| Chord { root, kind: CHORD_TYPES[t].0.to_owned(), intervals: CHORD_TYPES[t].1.to_vec() })
}

/// `stackType`: the type with exactly these intervals, or '?'.
fn stack_type(rel: &[f64]) -> &'static str {
    CHORD_TYPES.iter().find(|(_, iv)| *iv == rel).map_or("?", |(k, _)| k)
}

/// `stackedChord`: `notes` scale tones stacked in thirds from a degree.
fn stacked_chord(scale: &Scale, degree: f64, notes: usize) -> Chord {
    let root = scale.degree_to_midi_here(degree);
    let rel: Vec<f64> = (0..notes).map(|i| scale.degree_to_midi_here(degree + 2.0 * i as f64) - root).collect();
    Chord { root: mod12(root), kind: stack_type(&rel).to_owned(), intervals: rel }
}

/// `diatonicTriads`: one triad per degree.
pub fn diatonic_triads(scale: &Scale) -> Vec<Chord> {
    (0..scale.length()).map(|d| stacked_chord(scale, d as f64, 3)).collect()
}

const ROMAN_TENS: [&str; 10] = ["", "X", "XX", "XXX", "XL", "L", "LX", "LXX", "LXXX", "XC"];
const ROMAN_ONES: [&str; 10] = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];

/// `romanNumeral`: 1…99.
fn roman_numeral(n: f64) -> Result<String, NodeError> {
    if n.fract() != 0.0 || !(1.0..=99.0).contains(&n) {
        return Err(error(format!("no roman numeral for degree number: {}", number_to_string(n))));
    }
    let n = n as usize;
    Ok(format!("{}{}", ROMAN_TENS[n / 10], ROMAN_ONES[n % 10]))
}

/// `ROMAN_SUFFIX[type] ?? type`.
fn roman_suffix(kind: &str) -> &str {
    match kind {
        "maj" | "min" => "",
        "dim" => "o",
        "aug" => "+",
        "7" | "m7" => "7",
        "maj7" | "mMaj7" => "maj7",
        "dim7" => "o7",
        "m7b5" => "ø7",
        "aug7" => "+7",
        "6" | "m6" => "6",
        "9" | "m9" => "9",
        other => other,
    }
}

/// `chordToRoman`: the chord's degree in the scale as a numeral, lower case when the chord is
/// minor-ish; a root a semitone off a degree takes '#' or 'b' the way the line of fifths spells it.
pub fn chord_to_roman(ch: &Chord, scale: &Scale) -> Result<String, NodeError> {
    let degree_pc = |d: f64| mod12(scale.degree_to_midi_here(d));
    let mut degree = -1.0;
    let mut accidental = "";
    let mut flat_of = -1.0;
    let mut sharp_of = -1.0;
    for d in 0..scale.length() {
        let d = d as f64;
        let pc = degree_pc(d);
        if pc == ch.root {
            degree = d;
            break;
        }
        if flat_of < 0.0 && mod12(pc - 1.0) == ch.root {
            flat_of = d;
        }
        if sharp_of < 0.0 && mod12(pc + 1.0) == ch.root {
            sharp_of = d;
        }
    }
    if degree < 0.0 {
        let fifths_up = mod12(7.0 * (ch.root - degree_pc(0.0)));
        if sharp_of >= 0.0 && (fifths_up <= 6.0 || flat_of < 0.0) {
            degree = sharp_of;
            accidental = "#";
        } else if flat_of >= 0.0 {
            degree = flat_of;
            accidental = "b";
        }
    }
    if degree < 0.0 {
        return Err(error(format!(
            "chord root is not a scale degree or a semitone from one: {}",
            number_to_string(ch.root)
        )));
    }
    let roman = roman_numeral(degree + 1.0)?;
    let minorish = includes(&ch.intervals, 3.0) && !includes(&ch.intervals, 4.0);
    let numeral = if minorish { roman.to_ascii_lowercase() } else { roman };
    Ok(format!("{accidental}{numeral}{}", roman_suffix(&ch.kind)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::Value;

    #[test]
    fn chords_name_and_number_as_bellows_does() {
        // C6 and Am7 share their pitch classes; the bass decides, then the order of the types.
        let c6 = detect_chord(&[0.0, 4.0, 7.0, 9.0]).unwrap();
        let am7 = detect_chord(&[9.0, 0.0, 4.0, 7.0]).unwrap();
        assert_eq!((chord_name(&c6, false), chord_name(&am7, false)), ("C6".into(), "Am7".into()));
        assert_eq!(detect_chord(&[0.0, 7.0]), None);
        let major = Scale::new(&Value::from("C"), "major").unwrap();
        let triads: Vec<String> =
            diatonic_triads(&major).iter().map(|t| chord_to_roman(t, &major).unwrap()).collect();
        assert_eq!(triads, ["I", "ii", "iii", "IV", "V", "vi", "viio"]);
        let db = chord(1.0, "maj").unwrap();
        assert_eq!(chord_to_roman(&db, &major).unwrap(), "bII");
        let fs = chord(6.0, "maj").unwrap();
        assert_eq!(chord_to_roman(&fs, &major).unwrap(), "#IV");
        assert_eq!(chord(0.0, "valueOf").unwrap_err().0, "e.map is not a function");
    }
}
