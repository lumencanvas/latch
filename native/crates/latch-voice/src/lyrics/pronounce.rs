//! lyrics/pronounce.ts: text to pronunciation, word by word, with an IPA spelling.

use super::read::{LyricOptions, lyrics_to_syllables};
use super::types::{LexicalSet, Syllable};

/// `PronouncedWord`.
#[derive(Clone, Debug)]
pub struct PronouncedWord {
    pub text: String,
    pub ipa: String,
    pub syllables: Vec<Syllable>,
    pub sets: Vec<Option<LexicalSet>>,
}

/// `Pronunciation`.
#[derive(Clone, Debug)]
pub struct Pronunciation {
    pub words: Vec<PronouncedWord>,
    pub ipa: String,
    pub syllables: Vec<Syllable>,
}

/// `pronounce(text, opts)`.
pub fn pronounce(text: &str, opts: LyricOptions) -> Result<Pronunciation, String> {
    let syllables = lyrics_to_syllables(text, opts)?;
    let mut words = Vec::new();
    let mut current: Vec<Syllable> = Vec::new();
    let mut parts = String::new();
    for syl in &syllables {
        current.push(syl.clone());
        if !syl.word_end {
            continue;
        }
        let word = word_of(std::mem::take(&mut current));
        parts.push_str(&word.ipa);
        parts.push_str(if syl.phrase_end { " | " } else { " " });
        words.push(word);
    }
    if !current.is_empty() {
        let word = word_of(current);
        parts.push_str(&word.ipa);
        words.push(word);
    }
    let ipa = crate::js::trim(parts.strip_suffix(" | ").unwrap_or(&parts)).to_owned();
    Ok(Pronunciation { words, ipa, syllables })
}

/// `toIPA(text, opts)`.
pub fn to_ipa(text: &str, opts: LyricOptions) -> Result<String, String> {
    Ok(pronounce(text, opts)?.ipa)
}

fn word_of(syllables: Vec<Syllable>) -> PronouncedWord {
    let sung: Vec<&Syllable> = syllables.iter().filter(|s| !s.melisma).collect();
    let several = sung.len() > 1;
    let ipa = sung
        .iter()
        .map(|s| {
            let mark = match s.nucleus.stress {
                Some(1) if several => "ˈ",
                Some(2) if several => "ˌ",
                _ => "",
            };
            let mut body = String::from(mark);
            for seg in s.onset.iter().chain(std::iter::once(&s.nucleus)).chain(&s.coda) {
                body.push_str(&seg.ipa);
            }
            body
        })
        .collect::<Vec<_>>()
        .join(".");
    PronouncedWord {
        text: syllables.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join("-"),
        ipa,
        sets: syllables.iter().map(|s| s.nucleus.set).collect(),
        syllables,
    }
}
