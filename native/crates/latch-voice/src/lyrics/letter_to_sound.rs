//! lyrics/letter-to-sound.ts: a pronunciation for an English word no dictionary has.

use super::ipa::is_vowel;
use super::types::Segment;
use latch_value::jsstr::units;

/// `RULES`: (before, letters, after, phones), tried in this order at each position.
const RULES: &[(&str, &str, &str, &str)] = &[
    ("#C", "ed", "#", "ɛ d"),
    ("#CC", "ed", "#", "ɛ d"),
    ("#CCC", "ed", "#", "ɛ d"),
    ("#C", "es", "#", "ɛ s"),
    ("#CC", "es", "#", "ɛ s"),
    ("#y", "es", "#", "ɛ s"),
    ("t", "ed", "#", "ɪ d"),
    ("d", "ed", "#", "ɪ d"),
    ("k", "ed", "#", "t"),
    ("p", "ed", "#", "t"),
    ("s", "ed", "#", "t"),
    ("f", "ed", "#", "t"),
    ("x", "ed", "#", "t"),
    ("h", "ed", "#", "t"),
    ("c", "ed", "#", "t"),
    ("s", "es", "#", "ɪ z"),
    ("z", "es", "#", "ɪ z"),
    ("x", "es", "#", "ɪ z"),
    ("h", "es", "#", "ɪ z"),
    ("c", "es", "#", "ɪ z"),
    ("g", "es", "#", "ɪ z"),
    ("r", "s", "#", "z"),
    ("l", "s", "#", "z"),
    ("m", "s", "#", "z"),
    ("n", "s", "#", "z"),
    ("d", "s", "#", "z"),
    ("g", "s", "#", "z"),
    ("b", "s", "#", "z"),
    ("v", "s", "#", "z"),
    ("w", "s", "#", "z"),
    ("u", "s", "#", "s"),
    ("", "ng", "s#", "ŋ"),
    ("", "ng", "ing", "ŋ"),
    ("", "ng", "ly", "ŋ"),
    ("", "ng", "ed#", "ŋ"),
    ("", "n", "k", "ŋ"),
    ("", "iew", "", "j u"),
    ("f", "ew", "", "j u"),
    ("p", "ew", "", "j u"),
    ("m", "ew", "", "j u"),
    ("h", "ew", "", "j u"),
    ("", "ew", "", "u"),
    ("", "cious", "", "ʃ ə s"),
    ("", "tious", "", "ʃ ə s"),
    ("", "ous", "#", "ə s"),
    ("#h", "ow", "", "aʊ"),
    ("#n", "ow", "", "aʊ"),
    ("#c", "ow", "", "aʊ"),
    ("#w", "ow", "", "aʊ"),
    ("#v", "ow", "", "aʊ"),
    ("#all", "ow", "", "aʊ"),
    ("", "ow", "s#", "oʊ"),
    ("", "ow", "ing", "oʊ"),
    ("", "ow", "ly", "oʊ"),
    ("", "ow", "ed#", "oʊ"),
    ("#", "ow", "n", "oʊ"),
    ("l", "ow", "n", "oʊ"),
    ("h", "ow", "n", "oʊ"),
    ("n", "ow", "n", "oʊ"),
    ("gr", "ow", "n", "oʊ"),
    ("thr", "ow", "n", "oʊ"),
    ("", "o", "#", "oʊ"),
    ("", "o", "ld", "oʊ"),
    ("", "o", "lt", "oʊ"),
    ("", "i", "nd#", "aɪ"),
    ("", "i", "nds#", "aɪ"),
    ("", "i", "nding", "aɪ"),
    ("", "i", "ndly", "aɪ"),
    ("", "i", "ndness", "aɪ"),
    ("", "i", "ld#", "aɪ"),
    ("", "i", "ldly", "aɪ"),
    ("", "all", "#", "ɔ l"),
    ("", "all", "s#", "ɔ l"),
    ("", "all", "ing", "ɔ l"),
    ("", "all", "ed#", "ɔ l"),
    ("", "alk", "", "ɔ k"),
    ("w", "ar", "", "ɔ ɹ"),
    ("w", "a", "CC", "ɑ"),
    ("w", "a", "C#", "ɑ"),
    ("", "ea", "d#", "ɛ"),
    ("", "ea", "dy", "ɛ"),
    ("", "ea", "lth", "ɛ"),
    ("", "ea", "th#", "ɛ"),
    ("", "ea", "ther", "ɛ"),
    ("", "ea", "vy", "ɛ"),
    ("", "ea", "ven", "ɛ"),
    ("", "ea", "sant", "ɛ"),
    ("", "ea", "sure", "ɛ"),
    ("", "ea", "dow", "ɛ"),
    ("", "oo", "k", "ʊ"),
    ("g", "oo", "d", "ʊ"),
    ("w", "oo", "d", "ʊ"),
    ("h", "oo", "d", "ʊ"),
    ("t", "oo", "d", "ʊ"),
    ("f", "oo", "t", "ʊ"),
    ("d", "oo", "r", "ɔ"),
    ("fl", "oo", "r", "ɔ"),
    ("l", "o", "ve", "ʌ"),
    ("l", "o", "vi", "ʌ"),
    ("b", "o", "ve#", "ʌ"),
    ("c", "o", "ver", "ʌ"),
    ("s", "o", "me", "ʌ"),
    ("c", "o", "me", "ʌ"),
    ("w", "o", "n", "ʌ"),
    ("", "o", "ney", "ʌ"),
    ("", "o", "nth", "ʌ"),
    ("", "o", "ther", "ʌ"),
    ("", "o", "thing", "ʌ"),
    ("", "th", "er", "ð"),
    ("", "th", "e#", "ð"),
    ("", "ear", "l", "ɝ"),
    ("", "ear", "n", "ɝ"),
    ("", "ear", "ch", "ɝ"),
    ("", "ear", "th", "ɝ"),
    ("h", "ear", "d#", "ɝ"),
    ("h", "ear", "t", "ɑ ɹ"),
    ("C", "are", "#", "ɛ ɹ"),
    ("", "a", "rr", "æ"),
    ("C", "a", "rV", "ɛ"),
    ("", "i", "re#", "aɪ"),
    ("V", "sure", "", "ʒ ɚ"),
    ("#", "s", "ure", "ʃ"),
    ("", "ure", "#", "ʊ ɹ"),
    ("", "i", "ty#", "ɪ"),
    ("t", "i", "ve#", "ɪ"),
    ("C", "i", "ly#", "ə"),
    ("", "i", "ver", "ɪ"),
    ("", "i", "ven", "ɪ"),
    ("#", "a", "Ce#", "eɪ"),
    ("#", "a", "wa", "ə"),
    ("#", "a", "CV", "ə"),
    ("#", "u", "CV", "j u"),
    ("m", "u", "CV", "j u"),
    ("f", "u", "CV", "j u"),
    ("p", "u", "CV", "j u"),
    ("b", "u", "CV", "j u"),
    ("c", "u", "CV", "j u"),
    ("h", "u", "CV", "j u"),
    ("", "ough", "t", "ɔ"),
    ("", "ou", "l", "oʊ"),
    ("", "ou", "ng", "ʌ"),
    ("", "ou", "ble", "ʌ"),
    ("", "ou", "ntry", "ʌ"),
    ("f", "our", "", "ɔ ɹ"),
    ("p", "our", "", "ɔ ɹ"),
    ("c", "our", "", "ɔ ɹ"),
    ("s", "our", "", "ɔ ɹ"),
    ("#", "g", "i", "g"),
    ("w", "or", "n", "ɔ ɹ"),
    ("w", "or", "C", "ɝ"),
    ("", "er", "r", "ɛ"),
    ("VC", "er", "y#", "ɚ"),
    ("VC", "or", "y#", "ɚ"),
    ("VC", "or", "ies#", "ɚ"),
    ("", "a", "nge#", "eɪ"),
    ("", "a", "nges#", "eɪ"),
    ("", "a", "nged#", "eɪ"),
    ("", "a", "ngel", "eɪ"),
    ("", "n", "ge#", "n"),
    ("", "n", "ges#", "n"),
    ("", "n", "ged#", "n"),
    ("", "n", "gel", "n"),
    ("m", "n", "#", ""),
    ("#gu", "y", "#", "aɪ"),
    ("#", "gu", "V", "g"),
    ("", "eau", "t", "j u"),
    ("#", "al", "so", "ɔ l"),
    ("#", "al", "w", "ɔ l"),
    ("#", "al", "r", "ɔ l"),
    ("#", "al", "mo", "ɔ l"),
    ("#", "al", "th", "ɔ l"),
    ("Co", "s", "e#", "z"),
    ("Ci", "s", "e#", "z"),
    ("au", "s", "e#", "z"),
    ("ai", "s", "e#", "z"),
    ("oi", "s", "e#", "z"),
    ("ea", "s", "on", "z"),
    ("#h", "ere", "#", "ɪ ɹ"),
    ("h", "ere", "#", "ɛ ɹ"),
    ("", "ere", "#", "ɪ ɹ"),
    ("m", "o", "st", "oʊ"),
    ("p", "o", "st", "oʊ"),
    ("h", "o", "st", "oʊ"),
    ("#", "o", "nly", "oʊ"),
    ("VC", "e", "ly#", ""),
    ("VC", "e", "ful", ""),
    ("VC", "e", "ness", ""),
    ("VC", "e", "ment", ""),
    ("VC", "e", "less", ""),
    ("w", "a", "ter", "ɔ"),
    ("f", "a", "ther", "ɑ"),
    ("", "a", "Cow", "æ"),
    ("", "i", "Cow", "ɪ"),
    ("", "i", "rV", "ɪ"),
    ("#f", "or", "ev", "ɚ"),
    ("#f", "or", "g", "ɚ"),
    ("#", "o", "h#", "oʊ"),
    ("V", "h", "#", ""),
    ("", "aa", "", "ɑ"),
    ("#y", "e", "#", "i"),
    ("#h", "ey", "#", "eɪ"),
    ("", "eah", "#", "æ"),
    ("", "tion", "", "ʃ ə n"),
    ("", "sion", "", "ʒ ə n"),
    ("", "ture", "", "tʃ ɚ"),
    ("", "ough", "#", "oʊ"),
    ("", "augh", "", "ɔ"),
    ("", "igh", "", "aɪ"),
    ("", "eigh", "", "eɪ"),
    ("", "tch", "", "tʃ"),
    ("", "dge", "", "dʒ"),
    ("", "sch", "", "s k"),
    ("", "ch", "", "tʃ"),
    ("", "sh", "", "ʃ"),
    ("", "th", "", "θ"),
    ("", "ph", "", "f"),
    ("", "wh", "", "w"),
    ("", "ck", "", "k"),
    ("", "ng", "#", "ŋ"),
    ("", "ng", "", "ŋ g"),
    ("", "qu", "", "k w"),
    ("#", "kn", "", "n"),
    ("#", "wr", "", "ɹ"),
    ("", "gh", "", ""),
    ("", "ee", "", "i"),
    ("", "ea", "", "i"),
    ("", "oo", "", "u"),
    ("", "ou", "", "aʊ"),
    ("", "ow", "#", "oʊ"),
    ("", "ow", "", "aʊ"),
    ("", "oi", "", "ɔɪ"),
    ("", "oy", "", "ɔɪ"),
    ("", "ai", "", "eɪ"),
    ("", "ay", "", "eɪ"),
    ("", "au", "", "ɔ"),
    ("", "aw", "", "ɔ"),
    ("", "ie", "#", "aɪ"),
    ("", "ie", "", "i"),
    ("", "ei", "", "eɪ"),
    ("", "ey", "#", "i"),
    ("", "oa", "", "oʊ"),
    ("", "ue", "#", "u"),
    ("", "er", "#", "ɚ"),
    ("", "er", "C", "ɝ"),
    ("", "ir", "", "ɝ"),
    ("", "ur", "", "ɝ"),
    ("", "or", "", "ɔ ɹ"),
    ("", "ar", "", "ɑ ɹ"),
    ("C", "le", "#", "ə ɫ"),
    ("", "ed", "#", "d"),
    ("", "es", "#", "z"),
    ("C", "s", "#", "s"),
    ("V", "s", "#", "z"),
    ("#C", "y", "#", "aɪ"),
    ("#CC", "y", "#", "aɪ"),
    ("#CCC", "y", "#", "aɪ"),
    ("", "y", "#", "i"),
    ("#", "y", "", "j"),
    ("C", "y", "", "aɪ"),
    ("#C", "e", "#", "i"),
    ("#CC", "e", "#", "i"),
    ("", "e", "#", ""),
    ("#C", "a", "#", "ɑ"),
    ("#CC", "a", "#", "ɑ"),
    ("", "a", "CV", "eɪ"),
    ("", "a", "", "æ"),
    ("", "e", "", "ɛ"),
    ("", "i", "CV", "aɪ"),
    ("", "i", "", "ɪ"),
    ("", "o", "CV", "oʊ"),
    ("", "o", "", "ɑ"),
    ("", "u", "CV", "u"),
    ("", "u", "", "ʌ"),
    ("", "y", "", "ɪ"),
    ("", "c", "e", "s"),
    ("", "c", "i", "s"),
    ("", "c", "y", "s"),
    ("", "c", "", "k"),
    ("", "g", "e", "dʒ"),
    ("", "g", "i", "dʒ"),
    ("", "g", "", "g"),
    ("", "x", "", "k s"),
    ("", "j", "", "dʒ"),
    ("", "q", "", "k"),
    ("", "b", "", "b"),
    ("", "d", "", "d"),
    ("", "f", "", "f"),
    ("", "h", "", "h"),
    ("", "k", "", "k"),
    ("", "l", "", "l"),
    ("", "m", "", "m"),
    ("", "n", "", "n"),
    ("", "p", "", "p"),
    ("", "r", "", "ɹ"),
    ("", "s", "", "s"),
    ("", "t", "", "t"),
    ("", "v", "", "v"),
    ("", "w", "", "w"),
    ("", "z", "", "z"),
];

/// `letterToSound(word)`: a lower-case word to segments by rule.
pub fn letter_to_sound(word: &str) -> Vec<Segment> {
    let w = units(word);
    let mut phones: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < w.len() {
        let mut matched = false;
        for &(before, letters, after, said) in RULES {
            let l = letters.as_bytes();
            if !(i + l.len() <= w.len() && l.iter().enumerate().all(|(k, &b)| w[i + k] == u16::from(b))) {
                continue;
            }
            if !context_matches(&w, i as isize - 1, before, -1) {
                continue;
            }
            if !context_matches(&w, (i + l.len()) as isize, after, 1) {
                continue;
            }
            // `r[3] ? r[3].split(' ') : []`
            if !said.is_empty() {
                for p in said.split(' ') {
                    if !is_vowel(p) && phones.last() == Some(&p) {
                        continue;
                    }
                    phones.push(p);
                }
            }
            i += l.len();
            matched = true;
            break;
        }
        if !matched {
            i += 1;
        }
    }
    let mut at = phones.iter().position(|p| is_vowel(p) && *p != "ə" && *p != "ɚ");
    if at.is_none() {
        at = phones.iter().position(|p| is_vowel(p));
    }
    phones
        .iter()
        .enumerate()
        .map(
            |(k, &ipa)| if is_vowel(ipa) { Segment::stressed(ipa, u8::from(Some(k) == at)) } else { Segment::new(ipa) },
        )
        .collect()
}

fn is_vowel_letter(c: Option<u16>) -> bool {
    matches!(c, Some(u) if [b'a', b'e', b'i', b'o', b'u', b'y'].iter().any(|&v| u16::from(v) == u))
}

/// `contextMatches(word, at, context, dir)`, over the word's UTF-16 code units.
fn context_matches(word: &[u16], at: isize, context: &str, dir: isize) -> bool {
    let mut pos = at;
    let c = context.as_bytes();
    for k in 0..c.len() {
        let want = if dir == 1 { c[k] } else { c[c.len() - 1 - k] };
        let ch = if pos >= 0 && (pos as usize) < word.len() { Some(word[pos as usize]) } else { None };
        match want {
            b'#' => {
                if ch.is_some() {
                    return false;
                }
            }
            b'V' => {
                if !is_vowel_letter(ch) {
                    return false;
                }
            }
            b'C' => {
                if ch.is_none() || is_vowel_letter(ch) {
                    return false;
                }
            }
            lit => {
                if ch != Some(u16::from(lit)) {
                    return false;
                }
            }
        }
        pos += dir;
    }
    true
}
