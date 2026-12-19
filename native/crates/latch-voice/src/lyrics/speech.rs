//! lyrics/speech.ts: speech as notes, timed and pitched the way an accent speaks.

use super::durations::consonant_duration;
use super::types::{Segment, SungNote, Syllable};
use crate::data_types::{Prosody, Tune};
use latch_value::number::{js_max, js_min, js_pow};

const STRESSED_VOWEL: f64 = 0.18;
const UNSTRESSED_VOWEL: f64 = 0.09;
const VOWEL_PAIR: f64 = STRESSED_VOWEL + UNSTRESSED_VOWEL;
const STRESS_RATIO: f64 = 2.0;
const FINAL_LENGTHENING: f64 = 1.5;
const INHERENT_MEAN: f64 = 180.0;
const KLATT_FLOOR: f64 = 0.5;
const PHRASE_PAUSE: f64 = 0.28;
const INHALE: f64 = 0.32;
const AFTER_INHALE: f64 = 0.05;

/// `DEFAULT_PROSODY`.
pub const DEFAULT_PROSODY: Prosody =
    Prosody { tune: Tune::Fall, range: 4.0, declination: 2.0, rate: 1.0, stress_ratio: None };

fn inherent(v: &str) -> Option<f64> {
    Some(match v {
        "i" => 155.0,
        "ɪ" => 135.0,
        "e" => 190.0,
        "eɪ" => 190.0,
        "ɛ" => 150.0,
        "æ" => 230.0,
        "a" => 230.0,
        "ɑ" => 240.0,
        "ɒ" => 240.0,
        "ɔ" => 240.0,
        "o" => 220.0,
        "oʊ" => 220.0,
        "ʊ" => 160.0,
        "u" => 210.0,
        "ʌ" => 140.0,
        "ə" => 120.0,
        "ɚ" => 180.0,
        "ɝ" => 180.0,
        "aɪ" => 250.0,
        "aʊ" => 240.0,
        "ɔɪ" => 280.0,
        "ɨ" => 110.0,
        _ => return None,
    })
}

fn set_vowel(set: &str) -> Option<&'static str> {
    Some(match set {
        "KIT" => "ɪ",
        "DRESS" => "ɛ",
        "TRAP" => "æ",
        "LOT" => "ɑ",
        "STRUT" => "ʌ",
        "FOOT" => "ʊ",
        "BATH" => "æ",
        "CLOTH" => "ɔ",
        "NURSE" => "ɝ",
        "FLEECE" => "i",
        "FACE" => "eɪ",
        "PALM" => "ɑ",
        "THOUGHT" => "ɔ",
        "GOAT" => "oʊ",
        "GOOSE" => "u",
        "PRICE" => "aɪ",
        "CHOICE" => "ɔɪ",
        "MOUTH" => "aʊ",
        "NEAR" => "ɪ",
        "SQUARE" => "ɛ",
        "START" => "ɑ",
        "NORTH" => "ɔ",
        "FORCE" => "ɔ",
        "CURE" => "ʊ",
        "happY" => "i",
        "lettER" => "ɚ",
        "commA" => "ə",
        _ => return None,
    })
}

fn postvocalic(ipa: Option<&str>) -> f64 {
    match ipa {
        None => 1.0,
        Some("v" | "ð" | "z" | "ʒ") => 1.6,
        Some("b" | "d" | "g" | "dʒ") => 1.2,
        Some("p" | "t" | "k" | "tʃ" | "ʔ") => 0.7,
        Some("m" | "n" | "ŋ") => 0.85,
        Some(_) => 1.0,
    }
}

fn klatt_factor(span: &[Syllable], k: usize, last: bool, weight: f64) -> f64 {
    let syl = &span[k];
    let v = syl.nucleus.set.and_then(set_vowel).map_or_else(|| syl.nucleus.ipa.clone(), str::to_owned);
    let inh = inherent(&v).or_else(|| v.chars().next().and_then(|c| inherent(&c.to_string()))).unwrap_or(INHERENT_MEAN);
    let own = js_max(0.65, js_min(1.45, inh / INHERENT_MEAN));
    let mut f = 1.0;
    let mut a = k;
    while a > 0 && !span[a - 1].word_end {
        a -= 1;
    }
    let mut b = k;
    while b < span.len() - 1 && !span[b].word_end {
        b += 1;
    }
    if b > a {
        f *= 0.8;
    }
    if !syl.word_end && k < b {
        f *= 0.85;
    }
    let next = match syl.coda.first() {
        Some(c) => Some(c.ipa.as_str()),
        None if k < b => span[k + 1].onset.first().map(|c| c.ipa.as_str()),
        None => None,
    };
    let c = postvocalic(next);
    f *= if last { c } else { 0.7 + 0.3 * c };
    own * js_max(KLATT_FLOOR, 1.0 + (f - 1.0) * weight)
}

/// `SpeechOptions['breath']`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Breath {
    #[default]
    Between,
    All,
    None,
}

/// `SpeechOptions`.
#[derive(Clone, Copy, Default)]
pub struct SpeechOptions {
    pub hz: Option<f64>,
    pub rate: Option<f64>,
    pub prosody: Option<Prosody>,
    pub question: Option<bool>,
    pub breath: Breath,
}

/// `SpokenNote`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpokenNote {
    pub note: SungNote,
    pub rest: bool,
}

/// `SpeechPlan`.
pub struct SpeechPlan {
    pub syllables: Vec<Syllable>,
    pub notes: Vec<SpokenNote>,
}

fn cdur(c: &Segment) -> f64 {
    c.dur.unwrap_or_else(|| consonant_duration(&c.ipa))
}

fn note(time: f64, dur: f64, hz: f64) -> SpokenNote {
    SpokenNote { note: SungNote { time, dur, hz, vel: None }, rest: false }
}

/// `speechPlan(syllables, opts, questions)`.
pub fn speech_plan(syllables: &[Syllable], opts: &SpeechOptions, questions: &[bool]) -> SpeechPlan {
    let pro = opts.prosody.unwrap_or(DEFAULT_PROSODY);
    let hz = match opts.hz {
        Some(h) if h > 0.0 => h,
        _ => 110.0,
    };
    let rate = js_max(0.1, opts.rate.unwrap_or(1.0) * pro.rate);
    let ratio = js_max(0.5, pro.stress_ratio.unwrap_or(STRESS_RATIO));
    let unstressed_vowel = if ratio == STRESS_RATIO { UNSTRESSED_VOWEL } else { VOWEL_PAIR / (1.0 + ratio) };
    let stressed_vowel = if ratio == STRESS_RATIO { STRESSED_VOWEL } else { (VOWEL_PAIR * ratio) / (1.0 + ratio) };
    let klatt_weight = 0.5 + 0.5 * js_max(0.0, js_min(1.0, (ratio - 1.0) / (STRESS_RATIO - 1.0)));
    let mut out: Vec<SpokenNote> = Vec::new();
    let mut syl_out: Vec<Syllable> = Vec::new();
    let breath = opts.breath;
    let inhale = INHALE / rate.sqrt();
    let mut t = 0.0;
    let mut phrase = 0usize;
    let mut start = 0;
    while start < syllables.len() {
        let mut end = start;
        while end < syllables.len() - 1 && !syllables[end].phrase_end {
            end += 1;
        }
        let mut span: Vec<Syllable> = syllables[start..=end].to_vec();
        if breath == Breath::All || (breath == Breath::Between && phrase > 0) {
            let token = if phrase > 0 { "beat:in>" } else { "beat:in" };
            let first = &mut span[0];
            let mut onset = vec![
                Segment { dur: Some(inhale), ..Segment::new(token) },
                Segment { dur: Some(AFTER_INHALE), ..Segment::new("_") },
            ];
            onset.append(&mut first.onset);
            first.onset = onset;
        }
        let rising = questions.get(phrase).copied().unwrap_or(pro.tune == Tune::Rise);
        let (pitches, end_tone) = phrase_pitches(&span, &pro, rising);
        for k in 0..span.len() {
            let syl = &span[k];
            let last = k == span.len() - 1;
            let stressed = syl.nucleus.stress.is_some_and(|s| s > 0);
            let mut vowel = syl.nucleus.dur.unwrap_or_else(|| {
                (if stressed { stressed_vowel } else { unstressed_vowel }) * klatt_factor(&span, k, last, klatt_weight)
            });
            if last {
                vowel *= FINAL_LENGTHENING;
            }
            let mut consonants = 0.0;
            for c in &syl.coda {
                consonants += cdur(c);
            }
            if !last {
                for c in &span[k + 1].onset {
                    consonants += cdur(c);
                }
            }
            if last && let Some(tone) = end_tone {
                let first = (0.45 * vowel) / rate;
                let second = (0.55 * vowel + consonants) / rate;
                syl_out.push(Syllable { phrase_end: false, word_end: false, ..syl.clone() });
                syl_out.push(Syllable {
                    text: "~".to_owned(),
                    nucleus: syl.nucleus.clone(),
                    melisma: true,
                    word_end: syl.word_end,
                    phrase_end: syl.phrase_end,
                    ..Syllable::default()
                });
                out.push(note(t, first, hz * js_pow(2.0, pitches[k] / 12.0)));
                out.push(note(t + first, second, hz * js_pow(2.0, tone / 12.0)));
                t += first + second;
                continue;
            }
            let dur = (vowel + consonants) / rate;
            syl_out.push(syl.clone());
            out.push(note(t, dur, hz * js_pow(2.0, pitches[k] / 12.0)));
            t += dur;
        }
        if end < syllables.len() - 1 {
            let mut lead = 0.0;
            for c in &syllables[end + 1].onset {
                lead += cdur(c);
            }
            if breath != Breath::None {
                lead += inhale + AFTER_INHALE;
            }
            let dur = PHRASE_PAUSE / rate + lead;
            out.push(SpokenNote { note: SungNote { time: t, dur, hz: 0.0, vel: None }, rest: true });
            t += dur;
        }
        phrase += 1;
        start = end + 1;
    }
    SpeechPlan { syllables: syl_out, notes: out }
}

fn phrase_pitches(span: &[Syllable], pro: &Prosody, rising: bool) -> (Vec<f64>, Option<f64>) {
    let n = span.len();
    let nuclear = (0..n).rev().find(|&k| span[k].nucleus.stress.is_some_and(|s| s > 0)).unwrap_or(n - 1);
    let first_stressed = span.iter().position(|s| s.nucleus.stress == Some(1));
    let mut out = Vec::with_capacity(n);
    for (k, syl) in span.iter().enumerate() {
        let base = if n > 1 { -pro.declination * (k as f64 / (n - 1) as f64) } else { 0.0 };
        let stress = syl.nucleus.stress.unwrap_or(0);
        let mut st = base;
        if k < nuclear {
            if stress == 1 {
                st += pro.range * if Some(k) == first_stressed { 1.0 } else { 0.7 };
            } else if stress == 2 {
                st += pro.range * 0.35;
            }
        } else if k == nuclear {
            st += if rising { -0.25 * pro.range } else { pro.range };
        } else {
            let along = (k - nuclear) as f64 / (n - 1 - nuclear) as f64;
            st += if rising { pro.range * (0.4 + 0.8 * along) } else { -0.6 * pro.range * along - 0.2 * pro.range };
        }
        out.push(st);
    }
    if nuclear < n - 1 {
        return (out, None);
    }
    let tone = if rising { -pro.declination + pro.range } else { -pro.declination - 0.4 * pro.range };
    (out, Some(tone))
}
