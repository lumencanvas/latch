//! engines/vocal-phonemes.ts and vocal-beats.ts: what the vocal engine's `phoneme` parameter
//! indexes, and the release rules sung events time stops by.

use crate::data::{VOCAL_BEATS, VOCAL_PHONEMES};
use crate::lyrics::beat::{BEAT_PREFIX, vocal_beat_number};
use latch_value::jsstr::units;

/// `VOCAL_DEFAULT_PHONEME`.
pub const VOCAL_DEFAULT_PHONEME: f64 = 1.0;
/// `VOCAL_UNASPIRATED_VOT`.
pub const VOCAL_UNASPIRATED_VOT: f64 = 0.012;

/// `vocalPhonemeIndex(ipa)`: through the aliases, -1 for none.
pub fn vocal_phoneme_index(ipa: &str) -> i64 {
    let find = |s: &str| VOCAL_PHONEMES.iter().position(|p| *p == s).map(|i| i as i64);
    find(ipa).unwrap_or_else(|| {
        let alias = match ipa {
            "ɚ" => "ɝ",
            "ɡ" => "g",
            "r" => "ɹ",
            "ʧ" => "tʃ",
            "ʤ" => "dʒ",
            _ => return -1,
        };
        find(alias).unwrap_or(-1)
    })
}

/// `VocalClass`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    Silence,
    Vowel,
    Stop,
    Fricative,
    Affricate,
    Nasal,
    Approximant,
    Flap,
    Glottal,
}

/// `VOCAL_ACOUSTICS[i]`: class, aspiration, VOT.
pub fn acoustics(i: usize) -> Option<(Class, f64, f64)> {
    use Class::*;
    let ipa = *VOCAL_PHONEMES.get(i)?;
    Some(match ipa {
        "_" => (Silence, 0.0, 0.0),
        "p" => (Stop, 1.0, 0.058),
        "b" => (Stop, 0.0, 0.001),
        "t" => (Stop, 1.0, 0.07),
        "d" => (Stop, 0.0, 0.005),
        "k" => (Stop, 1.0, 0.08),
        "g" => (Stop, 0.0, 0.021),
        "f" | "v" | "θ" | "ð" | "s" | "z" | "ʃ" | "ʒ" => (Fricative, 0.0, 0.0),
        "h" | "ʔ" => (Glottal, 0.0, 0.0),
        "tʃ" | "dʒ" => (Affricate, 0.0, 0.0),
        "m" | "n" | "ŋ" => (Nasal, 0.0, 0.0),
        "l" | "ɹ" | "w" | "j" | "ɫ" => (Approximant, 0.0, 0.0),
        "ɾ" => (Flap, 0.0, 0.0),
        _ => (Vowel, 0.0, 0.0),
    })
}

fn class(i: i64) -> Option<Class> {
    if i < 0 { None } else { acoustics(i as usize).map(|a| a.0) }
}

/// Whether index `i` is a vowel (a beat, past the table, is not).
pub fn is_vowel_index(i: i64) -> bool {
    class(i) == Some(Class::Vowel)
}

/// `vocalReleaseAspirated(stop, prev)`.
pub fn release_aspirated(stop: i64, prev: i64) -> bool {
    let s = vocal_phoneme_index("s");
    matches!(stop.try_into().ok().and_then(acoustics), Some((Class::Stop, asp, _)) if asp > 0.0) && prev != s
}

/// `vocalReleaseVot(stop, prev, next)`.
pub fn release_vot(stop: i64, prev: i64, next: i64) -> f64 {
    let Some((Class::Stop, _, vot)) = stop.try_into().ok().and_then(acoustics) else { return 0.0 };
    let into = match class(next) {
        Some(Class::Vowel | Class::Silence) => 1,
        Some(Class::Approximant) => 2,
        _ => return 0.0,
    };
    if into == 1 && release_aspirated(stop, prev) {
        return vot;
    }
    if vot < VOCAL_UNASPIRATED_VOT { vot } else { VOCAL_UNASPIRATED_VOT }
}

/// `VOCAL_BEAT_BASE`.
pub fn beat_base() -> i64 {
    VOCAL_PHONEMES.len() as i64
}

/// `vocalIsBeat(idx)`.
pub fn is_beat(idx: i64) -> bool {
    idx >= beat_base() && idx < beat_base() + 2 * VOCAL_BEATS.len() as i64
}

/// `vocalBeatIndex(id, accent)`.
pub fn beat_index(id: &str, accent: bool) -> i64 {
    let n = vocal_beat_number(id);
    if n < 0 { -1 } else { beat_base() + 2 * n + i64::from(accent) }
}

/// `beatTokenIndex(token)`.
pub fn beat_token_index(token: &str) -> i64 {
    let Some(mut id) = token.strip_prefix(BEAT_PREFIX) else { return -1 };
    let accent = id.ends_with('>') && units(id).len() > 1;
    if accent {
        id = &id[..id.len() - 1];
    }
    beat_index(id, accent)
}
