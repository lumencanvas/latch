//! The shapes of bellows-voice's data (data.rs is generated from the package's exports).

use crate::lyrics::allophones::{LRule, TRule};

/// `ThRule`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThRule {
    Fricative,
    Stop,
    Front,
    Sibilant,
}

/// `RRule`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RRule {
    Approximant,
    Tap,
}

/// `Prosody['tune']`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tune {
    Fall,
    Rise,
}

/// `Prosody`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Prosody {
    pub tune: Tune,
    pub range: f64,
    pub declination: f64,
    pub rate: f64,
    pub stress_ratio: Option<f64>,
}

/// `Accent`. Records (`sets`, `holds`, `replace`, `raised`) are key and value pairs.
#[derive(Debug)]
pub struct Accent {
    pub id: &'static str,
    pub name: &'static str,
    pub region: Option<&'static str>,
    pub rhotic: bool,
    pub sets: &'static [(&'static str, &'static str)],
    pub hold: Option<f64>,
    pub holds: &'static [(&'static str, f64)],
    pub t: TRule,
    pub l: LRule,
    pub th: ThRule,
    pub r: RRule,
    pub h_drop: bool,
    pub devoice_final: bool,
    pub replace: &'static [(&'static str, &'static str)],
    pub raised: &'static [(&'static str, &'static str)],
    pub prosody: Option<Prosody>,
}

/// `record[key]` of one of an accent's records.
pub fn get<T: Copy>(record: &[(&'static str, T)], key: &str) -> Option<T> {
    record.iter().find(|(k, _)| *k == key).map(|&(_, v)| v)
}

/// `VoicePreset`, the parts the voice reads.
#[derive(Debug)]
pub struct VoicePreset {
    pub id: &'static str,
    pub group: &'static str,
    pub params: &'static [(&'static str, f64)],
    pub speech_hz: f64,
    pub range: [f64; 2],
}

/// `SHAPE_PRESETS[i]`.
#[derive(Debug)]
pub struct ShapePreset {
    pub id: &'static str,
    pub values: &'static [(&'static str, f64)],
}

/// `VOICE_SETTINGS[i]`.
#[derive(Debug)]
pub struct VoiceSetting {
    pub param: &'static str,
    pub neutral: Option<f64>,
}

/// One of the vocal engine's params.
#[derive(Debug)]
pub struct EngineParam {
    pub name: &'static str,
    pub min: f64,
    pub max: f64,
    pub default: f64,
}

/// `VOCAL_BEATS[i]`.
#[derive(Debug)]
pub struct VocalBeat {
    pub id: &'static str,
    pub role: &'static str,
    pub sustained: bool,
}

/// `BEAT_PRESETS[i]`.
#[derive(Debug)]
pub struct BeatPreset {
    pub id: &'static str,
    pub bpm: f64,
    pub swing: f64,
    pub text: &'static str,
}
