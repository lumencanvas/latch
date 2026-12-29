//! lyrics/ipa.ts: IPA text to segments.

use super::types::Segment;
use crate::js::{is_js_space, nfc, nfd};
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

/// `VOWEL_CHARS`: first characters of a vowel token.
const VOWEL_CHARS: &str = "iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɞʌɔæɐaɶɑɒɝɚ";
/// `CONSONANT_CHARS`.
const CONSONANT_CHARS: &str = concat!("pbtdʈɖcɟkgqɢʔ", "mɱnɳɲŋɴ", "ɸβfvθðszʃʒʂʐçʝxɣχʁħʕhɦɬɮɕʑ", "wʋɹɻjɥɰlɫɭʎɾɽrʀʙ");
/// `MULTI`: tokens longer than one character.
const MULTI: [&str; 7] = ["tʃ", "dʒ", "aɪ", "aʊ", "ɔɪ", "eɪ", "oʊ"];

/// `ALIASES`.
fn alias(c: char) -> Option<&'static str> {
    Some(match c {
        'ɡ' => "g",
        'ʧ' => "tʃ",
        'ʤ' => "dʒ",
        'ε' => "ɛ",
        'α' => "ɑ",
        'ᵻ' => "ɪ",
        'ᵿ' => "ʊ",
        'ɩ' => "ɪ",
        'ɷ' => "ʊ",
        'ʦ' => "ts",
        'ʣ' => "dz",
        'ʨ' => "tɕ",
        'ʥ' => "dʑ",
        _ => return None,
    })
}

/// `IPA_LETTER`.
static IPA_LETTER: LazyLock<RegExp> = LazyLock::new(|| {
    RegExp::new(r"^(?=[\p{Ll}\p{Lo}])[\p{Script=Latin}\p{Script=Greek}]$", "u").expect("IPA_LETTER compiles")
});

/// The silence a comma or a bar writes, as the vocal engine's '_' phoneme.
pub const PAUSE: &str = "_";
const PAUSE_DUR: f64 = 0.16;
const LONG_VOWEL_BASE: f64 = 0.15;
const LONG_CONSONANT_BASE: f64 = 0.09;
const LENGTH_FACTOR: f64 = 1.7;
const SYLLABIC_BELOW: char = '\u{329}';
const SYLLABIC_ABOVE: char = '\u{30D}';

pub const BREAK_NONE: u8 = 0;
pub const BREAK_SYLLABLE: u8 = 1;
pub const BREAK_WORD: u8 = 2;

/// `IpaReading`.
#[derive(Clone, Debug, Default)]
pub struct IpaReading {
    pub segments: Vec<Segment>,
    pub breaks: Vec<u8>,
}

/// `KNOWN.has(s)`: a vowel or consonant character, or one of the joined tokens.
pub fn known(s: &str) -> bool {
    let mut cs = s.chars();
    match (cs.next(), cs.next()) {
        (Some(c), None) => VOWEL_CHARS.contains(c) || CONSONANT_CHARS.contains(c),
        _ => MULTI.contains(&s),
    }
}

/// `isVowel(ipa)`: a vowel or diphthong symbol, by its first character.
pub fn is_vowel(ipa: &str) -> bool {
    ipa.chars().next().is_some_and(|c| VOWEL_CHARS.contains(c))
}

/// `tokenizeIpa(input)`.
pub fn tokenize_ipa(input: &str) -> Vec<Segment> {
    read_ipa(input).segments
}

/// `readIpa(input)`.
pub fn read_ipa(input: &str) -> IpaReading {
    let s: Vec<char> = prepare(input).chars().collect();
    let mut segments: Vec<Segment> = Vec::new();
    let mut breaks: Vec<u8> = Vec::new();
    let mut stress: u8 = 0;
    let mut i = 0;
    while i < s.len() {
        let ch = s[i];
        if ch == 'ˈ' || ch == '\'' {
            stress = 1;
            i += 1;
            continue;
        }
        if ch == 'ˌ' {
            stress = 2;
            i += 1;
            continue;
        }
        if ch == '.' {
            mark_break(&mut breaks, BREAK_SYLLABLE);
            i += 1;
            continue;
        }
        if ch == ',' || ch == '|' || ch == '‖' {
            mark_break(&mut breaks, BREAK_WORD);
            segments.push(Segment { dur: Some(PAUSE_DUR), ..Segment::new(PAUSE) });
            breaks.push(BREAK_NONE);
            i += 1;
            continue;
        }
        if is_js_space(ch) {
            mark_break(&mut breaks, BREAK_WORD);
            i += 1;
            continue;
        }
        if ch == 'ː' || ch == ':' {
            if let Some(last) = segments.last_mut() {
                let base = if is_vowel(&last.ipa) { LONG_VOWEL_BASE } else { LONG_CONSONANT_BASE };
                last.dur = Some(last.dur.unwrap_or(base) * LENGTH_FACTOR);
            }
            i += 1;
            continue;
        }
        let mut tok = ch.to_string();
        let mut multi = false;
        for m in MULTI {
            if starts_at(&s, i, m) {
                tok = m.to_owned();
                multi = true;
            }
        }
        i += if multi { tok.chars().count() } else { 1 };
        let mut syllabic = false;
        while i < s.len() && is_combining(s[i]) {
            if s[i] == SYLLABIC_BELOW || s[i] == SYLLABIC_ABOVE {
                syllabic = true;
            }
            i += 1;
        }
        if !known(&tok) && !IPA_LETTER.test(&tok) {
            continue;
        }
        if is_vowel(&tok) {
            segments.push(Segment::stressed(tok, stress));
            breaks.push(BREAK_NONE);
            stress = 0;
            continue;
        }
        if syllabic {
            segments.push(Segment::stressed("ə", stress));
            breaks.push(BREAK_NONE);
            stress = 0;
        }
        segments.push(Segment::new(tok));
        breaks.push(BREAK_NONE);
    }
    IpaReading { segments, breaks }
}

fn mark_break(breaks: &mut [u8], kind: u8) {
    if let Some(last) = breaks.last_mut()
        && *last < kind
    {
        *last = kind;
    }
}

fn starts_at(s: &[char], i: usize, token: &str) -> bool {
    token.chars().enumerate().all(|(k, c)| s.get(i + k) == Some(&c))
}

fn is_combining(c: char) -> bool {
    ('\u{300}'..='\u{36F}').contains(&c)
}

/// `prepare(input)`: NFC, then each unknown letter decomposed so its base survives, then aliases
/// and tie bars.
fn prepare(input: &str) -> String {
    let mut out = String::new();
    for ch in nfc(input).chars() {
        let one = ch.to_string();
        if known(&one) {
            out.push(ch);
            continue;
        }
        if let Some(a) = alias(ch) {
            out.push_str(a);
            continue;
        }
        let parts: Vec<char> = nfd(&one).chars().collect();
        if parts.len() > 1 {
            let head = nfc(&parts[..2].iter().collect::<String>());
            if known(&head) {
                out.push_str(&head);
                out.extend(&parts[2..]);
                continue;
            }
        }
        out.extend(parts);
    }
    out.chars().filter(|&c| c != '\u{35C}' && c != '\u{361}').collect()
}
