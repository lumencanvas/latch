//! `theory/scales.ts`: the `SCALES` table and `Scale`.

use super::notes::{mod12, octave_of, parse_note, parse_pitch_class};
use super::{Entry, at, error, lookup};
use latch_core::NodeError;
use latch_value::Value;
use latch_value::number::to_number;

/// `SCALES`, in its order.
pub const SCALES: &[(&str, &[f64])] = &[
    ("major", &[0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0]),
    ("ionian", &[0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0]),
    ("dorian", &[0.0, 2.0, 3.0, 5.0, 7.0, 9.0, 10.0]),
    ("phrygian", &[0.0, 1.0, 3.0, 5.0, 7.0, 8.0, 10.0]),
    ("lydian", &[0.0, 2.0, 4.0, 6.0, 7.0, 9.0, 11.0]),
    ("mixolydian", &[0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 10.0]),
    ("minor", &[0.0, 2.0, 3.0, 5.0, 7.0, 8.0, 10.0]),
    ("aeolian", &[0.0, 2.0, 3.0, 5.0, 7.0, 8.0, 10.0]),
    ("locrian", &[0.0, 1.0, 3.0, 5.0, 6.0, 8.0, 10.0]),
    ("harmonic minor", &[0.0, 2.0, 3.0, 5.0, 7.0, 8.0, 11.0]),
    ("phrygian dominant", &[0.0, 1.0, 4.0, 5.0, 7.0, 8.0, 10.0]),
    ("ukrainian dorian", &[0.0, 2.0, 3.0, 6.0, 7.0, 9.0, 10.0]),
    ("melodic minor", &[0.0, 2.0, 3.0, 5.0, 7.0, 9.0, 11.0]),
    ("lydian dominant", &[0.0, 2.0, 4.0, 6.0, 7.0, 9.0, 10.0]),
    ("altered", &[0.0, 1.0, 3.0, 4.0, 6.0, 8.0, 10.0]),
    ("major pentatonic", &[0.0, 2.0, 4.0, 7.0, 9.0]),
    ("minor pentatonic", &[0.0, 3.0, 5.0, 7.0, 10.0]),
    ("blues", &[0.0, 3.0, 5.0, 6.0, 7.0, 10.0]),
    ("bebop dominant", &[0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 10.0, 11.0]),
    ("bebop major", &[0.0, 2.0, 4.0, 5.0, 7.0, 8.0, 9.0, 11.0]),
    ("whole tone", &[0.0, 2.0, 4.0, 6.0, 8.0, 10.0]),
    ("octatonic half-whole", &[0.0, 1.0, 3.0, 4.0, 6.0, 7.0, 9.0, 10.0]),
    ("octatonic whole-half", &[0.0, 2.0, 3.0, 5.0, 6.0, 8.0, 9.0, 11.0]),
    ("chromatic", &[0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0]),
    ("hirajoshi", &[0.0, 2.0, 3.0, 7.0, 8.0]),
    ("in-sen", &[0.0, 1.0, 5.0, 7.0, 10.0]),
    ("iwato", &[0.0, 1.0, 5.0, 6.0, 10.0]),
    ("kumoi", &[0.0, 2.0, 3.0, 7.0, 9.0]),
    ("double harmonic", &[0.0, 1.0, 4.0, 5.0, 7.0, 8.0, 11.0]),
    ("hungarian minor", &[0.0, 2.0, 3.0, 6.0, 7.0, 8.0, 11.0]),
    ("neapolitan major", &[0.0, 1.0, 3.0, 5.0, 7.0, 9.0, 11.0]),
    ("neapolitan minor", &[0.0, 1.0, 3.0, 5.0, 7.0, 8.0, 11.0]),
    ("prometheus", &[0.0, 2.0, 4.0, 6.0, 9.0, 10.0]),
    ("enigmatic", &[0.0, 1.0, 4.0, 6.0, 8.0, 10.0, 11.0]),
];

/// A `Scale`: a root pitch class (fractional when the root was given as a fractional number), the
/// intervals, and the octave a degree lands in when none is given.
#[derive(Clone, Debug)]
pub struct Scale {
    pub root_pc: f64,
    default_octave: f64,
    pub intervals: &'static [f64],
    /// Membership per pitch class relative to the root.
    mask: [bool; 12],
}

impl Scale {
    /// `new Scale(root, name)`, `name` being the property key. A string root with a digit in it is
    /// a note name (its octave the default one), any other string a pitch class; anything else is
    /// taken as a number, a MIDI note from 12 up or below 0 setting the octave too.
    pub fn new(root: &Value, name: &str) -> Result<Scale, NodeError> {
        let intervals = match lookup(SCALES, name) {
            Entry::Own(iv) => Some(iv),
            Entry::Inherited => None,
            Entry::Missing => return Err(error(format!("unknown scale: {name}"))),
        };
        let (root_pc, default_octave) = match root {
            Value::Str(s) if s.bytes().any(|b| b.is_ascii_digit()) => {
                let midi = parse_note(s)?;
                (mod12(midi), octave_of(midi))
            }
            Value::Str(s) => (parse_pitch_class(s)?, 4.0),
            other => {
                let r = to_number(other);
                (mod12(r), if r.is_nan() || (0.0..12.0).contains(&r) { 4.0 } else { octave_of(r) })
            }
        };
        // An inherited table entry has no `slice`.
        let intervals = intervals.ok_or_else(|| error("s.slice is not a function"))?;
        let mut mask = [false; 12];
        for &iv in intervals {
            mask[mod12(iv) as usize] = true;
        }
        Ok(Scale { root_pc, default_octave, intervals, mask })
    }

    /// `scale.length`: how many notes to the octave.
    pub fn length(&self) -> usize {
        self.intervals.len()
    }

    /// `degreeToMidi(degree, octave)`: degree 0 is the root; degrees wrap into the octaves around.
    /// A degree that doesn't land on a whole index (a fraction, or past what `f64` holds exactly)
    /// reads an interval of `undefined`: `NaN`.
    pub fn degree_to_midi(&self, degree: f64, octave: f64) -> f64 {
        let n = self.intervals.len() as f64;
        let wrap = (degree / n).floor();
        let idx = degree - wrap * n;
        let interval = at(idx, self.intervals.len()).map_or(f64::NAN, |i| self.intervals[i]);
        (octave + 1.0) * 12.0 + self.root_pc + interval + wrap * 12.0
    }

    /// `degreeToMidi(degree)`, in the scale's own octave.
    pub fn degree_to_midi_here(&self, degree: f64) -> f64 {
        self.degree_to_midi(degree, self.default_octave)
    }

    /// `contains`: whether the note's pitch class is in the scale; `undefined` (`None`) when the
    /// root is fractional or either is `NaN`, the mask read off a whole index.
    pub fn contains(&self, midi: f64) -> Option<bool> {
        at(mod12(midi - self.root_pc), 12).map(|i| self.mask[i])
    }

    /// `quantize`: the nearest scale tone, ties going down; the note itself when none is near.
    pub fn quantize(&self, midi: f64) -> f64 {
        let has = |m: f64| self.contains(m) == Some(true);
        if has(midi) {
            return midi;
        }
        for d in 1..=6 {
            let d = f64::from(d);
            if has(midi - d) {
                return midi - d;
            }
            if has(midi + d) {
                return midi + d;
            }
        }
        midi
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_scale_reads_its_root_as_bellows_does() {
        let s = Scale::new(&Value::from("D"), "minor").unwrap();
        assert_eq!((s.quantize(61.0), s.quantize(66.0), s.degree_to_midi(-1.0, 4.0)), (60.0, 65.0, 60.0));
        let c4 = Scale::new(&Value::from("C3"), "major").unwrap();
        assert_eq!(c4.degree_to_midi_here(7.0), 60.0);
        let low = Scale::new(&Value::Num(-5.0), "major").unwrap();
        assert_eq!((low.root_pc, low.degree_to_midi_here(0.0)), (7.0, -5.0));
        let frac = Scale::new(&Value::Num(1.5), "major").unwrap();
        assert_eq!((frac.contains(60.0), frac.quantize(60.0)), (None, 60.0));
        assert_eq!(Scale::new(&Value::from("C"), "toString").unwrap_err().0, "s.slice is not a function");
        assert_eq!(Scale::new(&Value::from("H"), "toString").unwrap_err().0, "invalid pitch class: H");
        let major = Scale::new(&Value::from("C"), "major").unwrap();
        assert_eq!(major.degree_to_midi(1e20, 4.0), 171428571428571450000.0);
        assert!(major.degree_to_midi(0.5, 4.0).is_nan());
    }
}
