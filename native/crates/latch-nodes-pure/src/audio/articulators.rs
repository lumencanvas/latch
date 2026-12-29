//! What a bellows voice's mouth is doing as it's heard: the frames its articulator probe posts
//! (bellows-voice's probe/frame.ts), read at the time coming out of the speakers (probe/probe.ts).

use latch_core::net::Net;
use latch_value::{Map, Value};
use latch_voice::data::{VOCAL_BEATS, VOCAL_PHONEMES};
use std::collections::VecDeque;

/// `ARTICULATOR_FIELDS`.
const FIELDS: [&str; 14] = [
    "time",
    "sounding",
    "phoneme",
    "glottal",
    "jaw",
    "lipAperture",
    "lipProtrusion",
    "lipWidth",
    "labiodental",
    "tongueBodyX",
    "tongueBodyY",
    "tongueTipX",
    "tongueTipY",
    "velum",
];
const TIME: usize = 0;
const SOUNDING: usize = 1;
const PHONEME: usize = 2;
const GLOTTAL: usize = 3;
/// Frames kept: of the probe's 256, its ring reads back all but one.
const KEPT: usize = 255;

/// `ArticulatorFrame`: a frame's numbers, in [`FIELDS`]' order.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame([f64; FIELDS.len()]);

impl Frame {
    /// A frame as the probe posts it.
    fn posted(message: &Value) -> Option<Frame> {
        let Value::Array(numbers) = message else { return None };
        let mut frame = [0.0; FIELDS.len()];
        if numbers.len() != frame.len() {
            return None;
        }
        for (to, from) in frame.iter_mut().zip(numbers.iter()) {
            let Value::Num(n) = from else { return None };
            *to = *n;
        }
        Some(Frame(frame))
    }

    fn field(&self, name: &str) -> f64 {
        FIELDS.iter().position(|f| *f == name).map_or(f64::NAN, |i| self.0[i])
    }

    pub fn sounding(&self) -> bool {
        self.0[SOUNDING] != 0.0
    }

    /// `probePhonemeName`: IPA, a beat (`beat:B`, accented `beat:B>`), or nothing yet.
    pub fn phoneme(&self) -> String {
        let index = self.0[PHONEME];
        if index.is_nan() || index < 0.0 {
            return String::new();
        }
        let index = index as usize;
        if let Some(ipa) = VOCAL_PHONEMES.get(index) {
            return (*ipa).to_owned();
        }
        let beat = index - VOCAL_PHONEMES.len();
        VOCAL_BEATS
            .get(beat / 2)
            .map_or_else(String::new, |b| format!("beat:{}{}", b.id, if beat % 2 == 1 { ">" } else { "" }))
    }

    /// A field over `full`, 0 to 1.
    pub fn level(&self, name: &str, full: f64) -> f64 {
        let v = self.field(name) / full;
        if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 }
    }

    /// A field as it is, in centimetres.
    pub fn position(&self, name: &str) -> f64 {
        Some(self.field(name)).filter(|v| v.is_finite()).unwrap_or(0.0)
    }

    /// The library's `ArticulatorFrame` object.
    pub fn to_value(self) -> Value {
        let mut m: Map = FIELDS.iter().zip(self.0).map(|(k, v)| ((*k).to_owned(), Value::Num(v))).collect();
        m.insert("sounding".into(), Value::Bool(self.sounding()));
        m.insert("phoneme".into(), Value::Str(self.phoneme()));
        m.insert("phonemeIndex".into(), Value::Num(self.0[PHONEME]));
        Value::object(m)
    }
}

/// The frames a probe posted, oldest first.
#[derive(Default)]
pub struct Frames(VecDeque<Frame>);

impl Frames {
    /// `probe.heard()`: what `probe`'s voice is doing in the sound being heard now.
    pub fn heard(&mut self, net: &mut dyn Net, probe: &str) -> Option<Frame> {
        self.0.extend(net.audio_received(probe).iter().filter_map(Frame::posted));
        self.0.drain(..self.0.len().saturating_sub(KEPT));
        self.at(net.audio_heard_time())
    }

    /// `probe.at(time)`: between the two frames around it, the phoneme and whether it sounds from
    /// the earlier; outside those kept, the nearest.
    fn at(&self, time: f64) -> Option<Frame> {
        let after = self.0.partition_point(|f| f.0[TIME] <= time);
        let Some(next) = self.0.get(after) else { return self.0.back().copied() };
        let Some(before) = after.checked_sub(1).map(|i| self.0[i]) else { return Some(*next) };
        let u = (time - before.0[TIME]) / (next.0[TIME] - before.0[TIME]);
        let mut frame = before;
        for (v, to) in frame.0.iter_mut().zip(next.0).skip(GLOTTAL) {
            *v += (to - *v) * u;
        }
        frame.0[TIME] = time;
        Some(frame)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(time: f64, phoneme: f64, jaw: f64) -> Frame {
        let mut f = [0.0; 14];
        (f[TIME], f[SOUNDING], f[PHONEME], f[4]) = (time, 1.0, phoneme, jaw);
        Frame(f)
    }

    #[test]
    fn a_time_between_two_frames_is_between_their_mouths() {
        let frames = Frames([frame(1.0, 0.0, 0.0), frame(2.0, 1.0, 2.0), frame(3.0, 2.0, 1.0)].into());
        let at = |t: f64| frames.at(t).expect("a frame");
        assert_eq!((at(1.25).field("jaw"), at(1.25).0[PHONEME], at(1.25).0[TIME]), (0.5, 0.0, 1.25));
        assert_eq!(at(2.0), frame(2.0, 1.0, 2.0));
        assert_eq!((at(0.0), at(9.0)), (frame(1.0, 0.0, 0.0), frame(3.0, 2.0, 1.0)));
        assert_eq!(Frames::default().at(1.0), None);
    }

    #[test]
    fn phonemes_are_named_as_the_library_names_them() {
        let beats = VOCAL_PHONEMES.len() as f64;
        assert_eq!(frame(0.0, -1.0, 0.0).phoneme(), "");
        assert_eq!(frame(0.0, 0.0, 0.0).phoneme(), VOCAL_PHONEMES[0]);
        assert_eq!(frame(0.0, beats, 0.0).phoneme(), format!("beat:{}", VOCAL_BEATS[0].id));
        assert_eq!(frame(0.0, beats + 3.0, 0.0).phoneme(), format!("beat:{}>", VOCAL_BEATS[1].id));
        assert_eq!(frame(0.0, 9999.0, 0.0).phoneme(), "");
    }
}
