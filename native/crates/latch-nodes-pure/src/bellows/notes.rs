//! `theory/notes.ts`: pitch classes and note names. MIDI 60 is C4; accidentals are `#` and `b`,
//! doubled for double sharps and flats.

use super::{at, error};
use latch_core::NodeError;
use latch_value::number::parse_int;

const SHARP_NAMES: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES: [&str; 12] = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

/// `mod12`: `((n % 12) + 12) % 12`, fractions and `NaN` kept.
pub fn mod12(n: f64) -> f64 {
    ((n % 12.0) + 12.0) % 12.0
}

/// `octaveOf`: C4 = 60 is octave 4.
pub fn octave_of(midi: f64) -> f64 {
    (midi / 12.0).floor() - 1.0
}

/// `LETTER_PC[letter.toUpperCase()]`.
fn letter_pc(c: char) -> Option<f64> {
    Some(match c.to_ascii_uppercase() {
        'C' => 0.0,
        'D' => 2.0,
        'E' => 4.0,
        'F' => 5.0,
        'G' => 7.0,
        'A' => 9.0,
        'B' => 11.0,
        _ => return None,
    })
}

/// `/^([A-Ga-g])([#b]*)(rest)$/`: the letter's pitch class plus the accidentals, and what follows.
fn letter_and_accidentals(name: &str) -> Option<(f64, &str)> {
    let mut chars = name.chars();
    let pc = letter_pc(chars.next()?)?;
    let rest = chars.as_str();
    let tail = rest.trim_start_matches(['#', 'b']);
    let accidentals = &rest[..rest.len() - tail.len()];
    let offset: f64 = accidentals.chars().map(|c| if c == '#' { 1.0 } else { -1.0 }).sum();
    Some((pc + offset, tail))
}

/// `parsePitchClass`: 'C', 'F#', 'Bb' to 0…11.
pub fn parse_pitch_class(name: &str) -> Result<f64, NodeError> {
    match letter_and_accidentals(name) {
        Some((pc, "")) => Ok(mod12(pc)),
        _ => Err(error(format!("invalid pitch class: {name}"))),
    }
}

/// `parseNote`: 'C#4', 'Db-1', 'g3' to a MIDI number (`NOTE_RE`'s octave is `-?\d+`, ASCII).
pub fn parse_note(name: &str) -> Result<f64, NodeError> {
    let octave = letter_and_accidentals(name).and_then(|(pc, tail)| {
        let digits = tail.strip_prefix('-').unwrap_or(tail);
        (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then(|| (pc, parse_int(tail, 10.0)))
    });
    match octave {
        Some((pc, octave)) => Ok((octave + 1.0) * 12.0 + pc),
        None => Err(error(format!("invalid note: {name}"))),
    }
}

/// `pitchClassName`: sharp spellings unless `flats`. `undefined` for a fractional pitch class
/// (the names array read at a fraction).
pub fn pitch_class_name(pc: f64, flats: bool) -> Option<&'static str> {
    let names = if flats { &FLAT_NAMES } else { &SHARP_NAMES };
    at(mod12(pc), 12).map(|i| names[i])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_parse_as_bellows_parses_them() {
        assert_eq!(parse_pitch_class("Bb").unwrap(), 10.0);
        assert_eq!(parse_pitch_class("c##").unwrap(), 2.0);
        assert_eq!(parse_pitch_class("Cb").unwrap(), 11.0);
        assert_eq!(parse_pitch_class("H").unwrap_err().0, "invalid pitch class: H");
        assert_eq!(parse_pitch_class("C4").unwrap_err().0, "invalid pitch class: C4");
        assert_eq!(parse_note("C4").unwrap(), 60.0);
        assert_eq!(parse_note("Db-1").unwrap(), 1.0);
        assert_eq!(parse_note("B#3").unwrap(), 60.0);
        assert_eq!(parse_note("C-").unwrap_err().0, "invalid note: C-");
        assert_eq!(parse_note("C4.5").unwrap_err().0, "invalid note: C4.5");
        assert_eq!(pitch_class_name(-1.0, true), Some("B"));
        assert_eq!(pitch_class_name(1.5, false), None);
    }
}
