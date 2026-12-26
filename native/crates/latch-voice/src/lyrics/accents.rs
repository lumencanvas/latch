//! lyrics/accents.ts: an accent re-voices the English reader's General American (the accents
//! themselves are data.rs, from the package).

use super::ipa::is_vowel;
use super::types::{Segment, Syllable};
use crate::data::ACCENTS;
use crate::data_types::{Accent, RRule, ThRule, get};

/// `resolveAccent(accent)`: General American when left out; an unknown id throws.
pub fn resolve_accent(accent: Option<&str>) -> Result<&'static Accent, String> {
    let Some(id) = accent else { return Ok(&ACCENTS[0]) };
    ACCENTS.iter().find(|a| a.id == id).ok_or_else(|| {
        let ids: Vec<&str> = ACCENTS.iter().map(|a| a.id).collect();
        format!("unknown accent \"{id}\"; built in: {}", ids.join(", "))
    })
}

/// `Realization`.
pub struct Realization {
    pub vowels: Vec<char>,
    pub r: Option<&'static str>,
}

/// `readRealization(ipa)`.
pub fn read_realization(ipa: &str) -> Result<Realization, String> {
    let mut chars: Vec<char> = ipa.chars().filter(|c| !matches!(c, 'ː' | 'ˑ' | ':')).collect();
    let mut r = None;
    if let Some(&last) = chars.last()
        && matches!(last, 'ɹ' | 'ɾ' | 'r')
    {
        r = Some(match last {
            'ɾ' => "ɾ",
            _ => "ɹ",
        });
        chars.pop();
    }
    let vowels: Vec<char> = chars.iter().copied().filter(|c| is_vowel(&c.to_string())).collect();
    if vowels.is_empty() || vowels.len() > 2 || vowels.len() != chars.len() {
        return Err(format!("accent realization \"{ipa}\" is not one or two vowels and an optional r"));
    }
    Ok(Realization { vowels, r })
}

fn is_r(ipa: &str) -> bool {
    matches!(ipa, "ɹ" | "ɾ" | "r")
}

const VOICELESS: &[&str] = &["p", "t", "k", "f", "θ", "s", "ʃ", "tʃ", "h"];

/// `applyAccent(syllables, english, accent)`, in place.
pub fn apply_accent(syllables: &mut [Syllable], accent: &Accent) -> Result<(), String> {
    for i in 0..syllables.len() {
        if !syllables[i].english || syllables[i].melisma {
            continue;
        }
        let next = syllables.get(i + 1);
        let syl = &syllables[i];
        let linked = !syl.phrase_end && next.is_some_and(|n| n.english && !n.melisma && n.onset.is_empty());
        let after = syl.coda.first().or(if !syl.word_end { next.and_then(|n| n.onset.first()) } else { None });
        let before_voiceless = after.is_some_and(|a| VOICELESS.contains(&a.ipa.as_str()));
        let word_start = i == 0 || syllables[i - 1].word_end;
        let syl = &mut syllables[i];
        voice_vowel(syl, accent, linked, before_voiceless)?;
        consonants(syl, accent, word_start);
    }
    Ok(())
}

fn voice_vowel(syl: &mut Syllable, accent: &Accent, linked: bool, before_voiceless: bool) -> Result<(), String> {
    let set = syl.nucleus.set;
    let raised = match set {
        Some(s) if before_voiceless => get(accent.raised, s),
        _ => None,
    };
    let spec = raised.or_else(|| set.and_then(|s| get(accent.sets, s)));
    let had_r = syl.nucleus.ipa == "ɝ" || syl.nucleus.ipa == "ɚ";
    if let Some(spec) = spec {
        let real = read_realization(spec)?;
        syl.nucleus.ipa = real.vowels.iter().collect();
        if let Some(rr) = real.r {
            let r = if accent.r == RRule::Tap { "ɾ" } else { rr };
            if syl.coda.first().is_some_and(|c| is_r(&c.ipa)) {
                syl.coda[0].ipa = r.to_owned();
            } else {
                syl.coda.insert(0, Segment::new(r));
            }
        } else if had_r && !accent.rhotic && linked {
            syl.coda.insert(0, Segment::new("ɹ"));
        }
    }
    if !accent.rhotic {
        drop_coda_r(syl, linked);
    }
    if syl.nucleus.ipa.chars().count() == 2
        && let Some(s) = set
        && let Some(hold) = get(accent.holds, s).or(accent.hold)
    {
        syl.nucleus.hold = Some(0f64.max(1f64.min(hold)));
    }
    Ok(())
}

fn drop_coda_r(syl: &mut Syllable, linked: bool) {
    let mut k = syl.coda.len();
    while k > 0 {
        k -= 1;
        if !is_r(&syl.coda[k].ipa) {
            continue;
        }
        let last = k == syl.coda.len() - 1;
        if last && linked {
            continue;
        }
        syl.coda.remove(k);
    }
}

fn devoice(ipa: &str) -> Option<&'static str> {
    Some(match ipa {
        "b" => "p",
        "d" => "t",
        "g" => "k",
        "v" => "f",
        "z" => "s",
        "ð" => "θ",
        "ʒ" => "ʃ",
        "dʒ" => "tʃ",
        _ => return None,
    })
}

fn consonants(syl: &mut Syllable, accent: &Accent, word_start: bool) {
    for onset in [true, false] {
        let segs = if onset { &mut syl.onset } else { &mut syl.coda };
        for (k, s) in segs.iter_mut().enumerate() {
            let first = word_start && onset && k == 0;
            match accent.th {
                ThRule::Stop => {
                    if s.ipa == "θ" {
                        s.ipa = "t".into();
                    } else if s.ipa == "ð" {
                        s.ipa = "d".into();
                    }
                }
                ThRule::Front => {
                    if s.ipa == "θ" {
                        s.ipa = "f".into();
                    } else if s.ipa == "ð" {
                        s.ipa = if first { "d" } else { "v" }.into();
                    }
                }
                ThRule::Sibilant => {
                    if s.ipa == "θ" {
                        s.ipa = "s".into();
                    } else if s.ipa == "ð" {
                        s.ipa = "z".into();
                    }
                }
                ThRule::Fricative => {}
            }
            if accent.r == RRule::Tap && s.ipa == "ɹ" {
                s.ipa = "ɾ".into();
            }
            if let Some(swap) = get(accent.replace, &s.ipa) {
                s.ipa = swap.into();
            }
        }
    }
    if accent.devoice_final && syl.word_end {
        let mut k = syl.coda.len();
        while k > 0 {
            k -= 1;
            let Some(v) = devoice(&syl.coda[k].ipa) else { break };
            syl.coda[k].ipa = v.into();
        }
    }
    if accent.h_drop && word_start && syl.onset.first().is_some_and(|s| s.ipa == "h") {
        syl.onset.remove(0);
    }
}
