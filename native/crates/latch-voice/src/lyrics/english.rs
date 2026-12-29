//! lyrics/english.ts: a written English word to its segments, and the English front end.

use super::arpabet::arpabet_to_segments;
use super::ipa::is_vowel;
use super::letter_to_sound::letter_to_sound;
use super::lexical_sets::tag_lexical_sets;
use super::syllabify::{split_spelling, syllabify_segments, vowelless};
use super::types::{Dictionary, Segment, Syllable};
use crate::js::{nfd, to_lower};
use latch_value::jsstr::units;
use std::collections::HashMap;
use std::sync::LazyLock;

/// `EnglishOptions`.
#[derive(Clone, Copy, Default)]
pub struct EnglishOptions<'a> {
    pub dictionary: Option<&'a Dictionary>,
    pub reduce: bool,
}

/// `HOMOGRAPHS`.
const HOMOGRAPHS: &[(&str, &str)] = &[
    ("wind", "W IH1 N D"),
    ("read", "R IY1 D"),
    ("live", "L IH1 V"),
    ("lead", "L IY1 D"),
    ("close", "K L OW1 Z"),
    ("wound", "W UW1 N D"),
];

/// `FUNCTION_WORDS`.
const FUNCTION_WORDS: &[(&str, &str)] = &[
    ("a", "AH0"),
    ("an", "AE1 N"),
    ("the", "DH AH0"),
    ("of", "AH1 V"),
    ("to", "T UW1"),
    ("in", "IH0 N"),
    ("on", "AA1 N"),
    ("at", "AE1 T"),
    ("by", "B AY1"),
    ("for", "F AO1 R"),
    ("from", "F R AH1 M"),
    ("with", "W IH1 DH"),
    ("as", "AE1 Z"),
    ("and", "AH0 N D"),
    ("or", "AO1 R"),
    ("but", "B AH1 T"),
    ("nor", "N AO1 R"),
    ("so", "S OW1"),
    ("if", "IH1 F"),
    ("is", "IH1 Z"),
    ("am", "AE1 M"),
    ("are", "AA1 R"),
    ("was", "W AA1 Z"),
    ("were", "W ER1"),
    ("be", "B IY1"),
    ("been", "B IH1 N"),
    ("do", "D UW1"),
    ("does", "D AH1 Z"),
    ("did", "D IH1 D"),
    ("has", "HH AE1 Z"),
    ("have", "HH AE1 V"),
    ("had", "HH AE1 D"),
    ("will", "W IH1 L"),
    ("would", "W UH1 D"),
    ("can", "K AE1 N"),
    ("could", "K UH1 D"),
    ("should", "SH UH1 D"),
    ("shall", "SH AE1 L"),
    ("may", "M EY1"),
    ("might", "M AY1 T"),
    ("must", "M AH1 S T"),
    ("it", "IH1 T"),
    ("its", "IH1 T S"),
    ("i", "AY1"),
    ("you", "Y UW1"),
    ("he", "HH IY1"),
    ("she", "SH IY1"),
    ("we", "W IY1"),
    ("they", "DH EY1"),
    ("me", "M IY1"),
    ("him", "HH IH1 M"),
    ("her", "HH ER1"),
    ("us", "AH1 S"),
    ("them", "DH EH1 M"),
    ("my", "M AY1"),
    ("your", "Y AO1 R"),
    ("his", "HH IH1 Z"),
    ("our", "AW1 ER0"),
    ("their", "DH EH1 R"),
    ("this", "DH IH1 S"),
    ("that", "DH AE1 T"),
    ("than", "DH AE1 N"),
    ("then", "DH EH1 N"),
    ("there", "DH EH1 R"),
    ("not", "N AA1 T"),
    ("no", "N OW1"),
];

/// `IRREGULAR`, then `NUMBER_WORDS` (spread at its end).
const IRREGULAR: &[(&str, &str)] = &[
    ("one", "W AH1 N"),
    ("once", "W AH1 N S"),
    ("what", "W AH1 T"),
    ("who", "HH UW1"),
    ("two", "T UW1"),
    ("into", "IH1 N T UW0"),
    ("through", "TH R UW1"),
    ("where", "W EH1 R"),
    ("these", "DH IY1 Z"),
    ("those", "DH OW1 Z"),
    ("thee", "DH IY1"),
    ("thou", "DH AW1"),
    ("thy", "DH AY1"),
    ("thine", "DH AY1 N"),
    ("though", "DH OW1"),
    ("people", "P IY1 P AH0 L"),
    ("eye", "AY1"),
    ("eyes", "AY1 Z"),
    ("said", "S EH1 D"),
    ("any", "EH1 N IY0"),
    ("many", "M EH1 N IY0"),
    ("anywhere", "EH1 N IY0 W EH2 R"),
    ("anything", "EH1 N IY0 TH IH2 NG"),
    ("anyone", "EH1 N IY0 W AH2 N"),
    ("everything", "EH1 V R IY0 TH IH2 NG"),
    ("everywhere", "EH1 V R IY0 W EH2 R"),
    ("everyone", "EH1 V R IY0 W AH2 N"),
    ("great", "G R EY1 T"),
    ("friend", "F R EH1 N D"),
    ("hour", "AW1 R"),
    ("whole", "HH OW1 L"),
    ("woman", "W UH1 M AH0 N"),
    ("women", "W IH1 M AH0 N"),
    ("touch", "T AH1 CH"),
    ("ocean", "OW1 SH AH0 N"),
    ("together", "T AH0 G EH1 DH ER0"),
    ("get", "G EH1 T"),
    ("forget", "F ER0 G EH1 T"),
    ("give", "G IH1 V"),
    ("again", "AH0 G EH1 N"),
    ("against", "AH0 G EH1 N S T"),
    ("because", "B IH0 K AO1 Z"),
    ("even", "IY1 V IH0 N"),
    ("busy", "B IH1 Z IY0"),
    ("sure", "SH UH1 R"),
    ("sugar", "SH UH1 G ER0"),
    ("enough", "IH0 N AH1 F"),
    ("young", "Y AH1 NG"),
    ("done", "D AH1 N"),
    ("gone", "G AO1 N"),
    ("none", "N AH1 N"),
    ("bear", "B EH1 R"),
    ("wear", "W EH1 R"),
    ("break", "B R EY1 K"),
    ("guy", "G AY1"),
    ("buy", "B AY1"),
    ("lose", "L UW1 Z"),
    ("move", "M UW1 V"),
    ("goes", "G OW1 Z"),
    ("door", "D AO1 R"),
    ("fire", "F AY1 R"),
    ("desire", "D IH0 Z AY1 R"),
    ("i'm", "AY1 M"),
    ("i'll", "AY1 L"),
    ("i've", "AY1 V"),
    ("i'd", "AY1 D"),
    ("you're", "Y UH1 R"),
    ("you'll", "Y UW1 L"),
    ("you've", "Y UW1 V"),
    ("we're", "W IY1 R"),
    ("we'll", "W IY1 L"),
    ("they're", "DH EH1 R"),
    ("don't", "D OW1 N T"),
    ("won't", "W OW1 N T"),
    ("can't", "K AE1 N T"),
    ("isn't", "IH1 Z AH0 N T"),
    ("it's", "IH1 T S"),
    ("that's", "DH AE1 T S"),
    ("there's", "DH EH1 R Z"),
    ("let's", "L EH1 T S"),
    ("ain't", "EY1 N T"),
    ("didn't", "D IH1 D AH0 N T"),
    ("doesn't", "D AH1 Z AH0 N T"),
    ("wasn't", "W AA1 Z AH0 N T"),
    ("couldn't", "K UH1 D AH0 N T"),
    ("wouldn't", "W UH1 D AH0 N T"),
    ("shouldn't", "SH UH1 D AH0 N T"),
    ("he's", "HH IY1 Z"),
    ("she's", "SH IY1 Z"),
    ("what's", "W AH1 T S"),
    ("o'er", "OW1 R"),
    ("ne'er", "N EH1 R"),
    ("e'er", "EH1 R"),
    ("square", "S K W EH1 R"),
    ("squares", "S K W EH1 R Z"),
    ("squared", "S K W EH1 R D"),
    ("billion", "B IH1 L Y AH0 N"),
    ("dollar", "D AA1 L ER0"),
    ("dollars", "D AA1 L ER0 Z"),
    ("eighteen", "EY0 T IY1 N"),
    ("eighteenth", "EY0 T IY1 N TH"),
    ("eighth", "EY1 T TH"),
    ("eightieth", "EY1 T IY0 IH0 TH"),
    ("eleven", "IH0 L EH1 V AH0 N"),
    ("eleventh", "IH0 L EH1 V AH0 N TH"),
    ("fifteen", "F IH0 F T IY1 N"),
    ("fifteenth", "F IH0 F T IY1 N TH"),
    ("fiftieth", "F IH1 F T IY0 IH0 TH"),
    ("fortieth", "F AO1 R T IY0 IH0 TH"),
    ("fourteen", "F AO1 R T IY1 N"),
    ("fourteenth", "F AO1 R T IY1 N TH"),
    ("hundred", "HH AH1 N D R AH0 D"),
    ("hundreds", "HH AH1 N D R AH0 D Z"),
    ("hundredth", "HH AH1 N D R AH0 D TH"),
    ("million", "M IH1 L Y AH0 N"),
    ("millions", "M IH1 L Y AH0 N Z"),
    ("millionth", "M IH1 L Y AH0 N TH"),
    ("minus", "M AY1 N AH0 S"),
    ("nineteen", "N AY1 N T IY1 N"),
    ("nineteenth", "N AY1 N T IY1 N TH"),
    ("nineties", "N AY1 N T IY0 Z"),
    ("ninetieth", "N AY1 N T IY0 IH0 TH"),
    ("ninety", "N AY1 N T IY0"),
    ("ninth", "N AY1 N TH"),
    ("o'clock", "AH0 K L AA1 K"),
    ("percent", "P ER0 S EH1 N T"),
    ("second", "S EH1 K AH0 N D"),
    ("seven", "S EH1 V AH0 N"),
    ("seventeen", "S EH1 V AH0 N T IY1 N"),
    ("seventeenth", "S EH1 V AH0 N T IY1 N TH"),
    ("seventh", "S EH1 V AH0 N TH"),
    ("seventies", "S EH1 V AH0 N T IY0 Z"),
    ("seventieth", "S EH1 V AH0 N T IY0 IH0 TH"),
    ("seventy", "S EH1 V AH0 N T IY0"),
    ("sixteen", "S IH0 K S T IY1 N"),
    ("sixteenth", "S IH0 K S T IY1 N TH"),
    ("sixtieth", "S IH1 K S T IY0 IH0 TH"),
    ("thirteen", "TH ER1 T IY1 N"),
    ("thirteenth", "TH ER1 T IY1 N TH"),
    ("thirtieth", "TH ER1 T IY0 AH0 TH"),
    ("thirty", "TH ER1 T IY0"),
    ("thousand", "TH AW1 Z AH0 N D"),
    ("thousands", "TH AW1 Z AH0 N D Z"),
    ("thousandth", "TH AW1 Z AH0 N D TH"),
    ("trillion", "T R IH1 L Y AH0 N"),
    ("twentieth", "T W EH1 N T IY0 AH0 TH"),
    ("zero", "Z IH1 R OW0"),
];

/// `new Map(entries)`: a later entry for a key replaces an earlier one.
fn map(entries: &'static [(&'static str, &'static str)]) -> HashMap<&'static str, &'static str> {
    let mut m = HashMap::new();
    for &(k, v) in entries {
        m.insert(k, v);
    }
    m
}

static HOMOGRAPH_MAP: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| map(HOMOGRAPHS));
static FUNCTION_MAP: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| map(FUNCTION_WORDS));
static IRREGULAR_MAP: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| map(IRREGULAR));

/// `isHandWord(word)`.
pub fn is_hand_word(word: &str) -> bool {
    HOMOGRAPH_MAP.contains_key(word) || FUNCTION_MAP.contains_key(word) || IRREGULAR_MAP.contains_key(word)
}

/// `FUNCTION_WORDS.has(word)`.
pub fn is_function_word(word: &str) -> bool {
    FUNCTION_MAP.contains_key(word)
}

/// `REDUCES`.
const REDUCES: &[&str] = &["ʌ", "æ", "ɑ", "ɛ", "ɔ", "u", "ʊ"];
/// `KEEPS_VOWEL`.
const KEEPS_VOWEL: &[&str] = &["you", "do", "to", "who", "not", "no"];

/// `word.toLowerCase().replace(/^'+|'+$/g, '')`.
fn clean_word(word: &str) -> String {
    to_lower(word).trim_matches('\'').to_owned()
}

/// `pronounceEnglish(word, opts)`.
pub fn pronounce_english(word: &str, opts: EnglishOptions) -> Vec<Segment> {
    let clean = clean_word(word);
    let folded: String = nfd(&clean).chars().filter(|c| !('\u{300}'..='\u{36F}').contains(c)).collect();
    let entry = HOMOGRAPH_MAP
        .get(folded.as_str())
        .map(|s| s.to_string())
        .or_else(|| lookup(opts.dictionary, &clean, &folded))
        .or_else(|| FUNCTION_MAP.get(folded.as_str()).map(|s| s.to_string()))
        .or_else(|| IRREGULAR_MAP.get(folded.as_str()).map(|s| s.to_string()));
    if let Some(entry) = entry.filter(|e| !e.is_empty()) {
        let mut segs = arpabet_to_segments(&entry);
        if opts.reduce && FUNCTION_MAP.contains_key(folded.as_str()) {
            weaken(&mut segs, &folded);
        }
        return segs;
    }
    if clean.contains('-') {
        let mut out = Vec::new();
        for part in clean.split('-') {
            out.extend(pronounce_english(part, opts));
        }
        return out;
    }
    letter_to_sound(&folded)
}

/// `lookup(dictionary, clean, folded)`: `dictionary.get(clean) || (folded !== clean ?
/// dictionary.get(folded) : undefined)`. An empty pronunciation it returns still ends the `??`
/// chain, and then counts as none (`if (entry)`).
fn lookup(dictionary: Option<&Dictionary>, clean: &str, folded: &str) -> Option<String> {
    let d = dictionary?;
    if let Some(s) = d.get(clean).filter(|s| !s.is_empty()) {
        return Some(s.clone());
    }
    if folded != clean { d.get(folded).cloned() } else { None }
}

fn weaken(segs: &mut [Segment], word: &str) {
    let vowels = segs.iter().filter(|s| is_vowel(&s.ipa)).count();
    for s in segs.iter_mut() {
        if !is_vowel(&s.ipa) {
            continue;
        }
        s.stress = Some(0);
        if vowels == 1 && REDUCES.contains(&s.ipa.as_str()) && !KEEPS_VOWEL.contains(&word) {
            s.ipa = "ə".to_owned();
        }
    }
}

/// The English front end's `starts`.
pub fn starts(c: char) -> bool {
    is_english_letter(c)
}

/// The English front end's `continues`.
pub fn continues(c: char) -> bool {
    c == '-' || is_english_letter(c) || ('\u{300}'..='\u{36F}').contains(&c)
}

/// The English front end's `word`: `englishSyllables(word, opts)`.
pub fn english_syllables(word: &str, opts: EnglishOptions) -> Vec<Syllable> {
    let parts: Vec<&str> = word.split('-').filter(|p| !p.is_empty()).collect();
    let mut out = Vec::new();
    for part in &parts {
        let mut segs = pronounce_english(part, opts);
        tag_lexical_sets(part, &mut segs);
        let mut syllables = syllabify_segments(&segs);
        if syllables.is_empty()
            && let Some(carried) = vowelless(&segs)
        {
            syllables.push(carried);
        }
        let spelling =
            if parts.len() > 1 { vec![(*part).to_owned()] } else { split_spelling(part, syllables.len() as f64) };
        for (i, s) in syllables.into_iter().enumerate() {
            out.push(Syllable {
                text: spelling.get(i).cloned().unwrap_or_else(|| "~".to_owned()),
                onset: s.onset,
                nucleus: s.nucleus,
                coda: s.coda,
                english: true,
                ..Syllable::default()
            });
        }
    }
    out
}

/// `isEnglishLetter(c)`: A-Z, a-z, an apostrophe, or a precomposed Latin letter with accents.
fn is_english_letter(c: char) -> bool {
    if c.is_ascii_alphabetic() || c == '\'' {
        return true;
    }
    if (c as u32) < 0xC0 {
        return false;
    }
    // `c.normalize('NFD')`, read by UTF-16 code unit as the TypeScript reads it.
    let d = units(&nfd(&c.to_string()));
    if d.len() < 2 {
        return false;
    }
    if !(d[0] < 0x80 && (d[0] as u8).is_ascii_alphabetic()) {
        return false;
    }
    d[1..].iter().all(|&u| (0x300..=0x36F).contains(&u))
}
