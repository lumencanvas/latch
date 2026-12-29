//! lyrics/arpabet.ts: ARPAbet, the CMU Pronouncing Dictionary's phone set, to IPA segments.

use super::ipa::is_vowel;
use super::types::Segment;
use crate::js::{split_space, trim};

/// `ARPA`.
fn arpa(base: &str) -> Option<&'static str> {
    Some(match base {
        "AA" => "ɑ",
        "AE" => "æ",
        "AH" => "ʌ",
        "AO" => "ɔ",
        "AW" => "aʊ",
        "AY" => "aɪ",
        "EH" => "ɛ",
        "ER" => "ɝ",
        "EY" => "eɪ",
        "IH" => "ɪ",
        "IY" => "i",
        "OW" => "oʊ",
        "OY" => "ɔɪ",
        "UH" => "ʊ",
        "UW" => "u",
        "B" => "b",
        "CH" => "tʃ",
        "D" => "d",
        "DH" => "ð",
        "F" => "f",
        "G" => "g",
        "HH" => "h",
        "JH" => "dʒ",
        "K" => "k",
        "L" => "l",
        "M" => "m",
        "N" => "n",
        "NG" => "ŋ",
        "P" => "p",
        "R" => "ɹ",
        "S" => "s",
        "SH" => "ʃ",
        "T" => "t",
        "TH" => "θ",
        "V" => "v",
        "W" => "w",
        "Y" => "j",
        "Z" => "z",
        "ZH" => "ʒ",
        _ => return None,
    })
}

/// `arpabetToSegments(phones)`.
pub fn arpabet_to_segments(phones: &str) -> Vec<Segment> {
    let mut out = Vec::new();
    for ph in split_space(trim(phones)) {
        // PHONE: /^([A-Z]+)([012])?$/
        let digits = ph.strip_suffix(['0', '1', '2']);
        let (base, digit) = match digits {
            Some(b) => (b, ph.as_bytes()[ph.len() - 1]),
            None => (ph, b'0'),
        };
        if base.is_empty() || !base.bytes().all(|c| c.is_ascii_uppercase()) {
            continue;
        }
        let stress = match digit {
            b'1' => 1,
            b'2' => 2,
            _ => 0,
        };
        let Some(mut ipa) = arpa(base) else { continue };
        if stress == 0 && base == "AH" {
            ipa = "ə";
        }
        if stress == 0 && base == "ER" {
            ipa = "ɚ";
        }
        out.push(if is_vowel(ipa) { Segment::stressed(ipa, stress) } else { Segment::new(ipa) });
    }
    out
}
