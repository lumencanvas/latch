//! lyrics/read.ts: the router that walks a lyric and hands each word to the front end that claims it.

use super::accents::{apply_accent, resolve_accent};
use super::allophones::apply_allophones;
use super::english::{self, EnglishOptions};
use super::ipa_front_end;
use super::numbers::spell_out;
use super::types::{Dictionary, Syllable};
use crate::data_types::Accent;
use crate::js::{is_js_space, nfc};

/// The built-in front ends, in the order lyricsToSyllables gives them.
#[derive(Clone, Copy)]
pub enum FrontEnd<'a> {
    English(EnglishOptions<'a>),
    Ipa,
}

impl FrontEnd<'_> {
    fn starts(&self, c: char) -> bool {
        match self {
            FrontEnd::English(_) => english::starts(c),
            FrontEnd::Ipa => ipa_front_end::starts(c),
        }
    }

    fn continues(&self, c: char) -> bool {
        match self {
            FrontEnd::English(_) => english::continues(c),
            FrontEnd::Ipa => ipa_front_end::continues(c),
        }
    }

    fn word(&self, w: &str) -> Vec<Syllable> {
        match self {
            FrontEnd::English(opts) => english::english_syllables(w, *opts),
            FrontEnd::Ipa => ipa_front_end::word(w),
        }
    }
}

/// `/[\p{L}\p{M}\p{N}]/u`.
fn wordlike(c: char) -> bool {
    crate::re!(r"[\p{L}\p{M}\p{N}]", "u").test(&c.to_string())
}

fn is_phrase_punct(c: char) -> bool {
    matches!(c, '.' | ',' | ';' | ':' | '!' | '?' | '\n')
}

/// `readLyrics(text, frontEnds)`.
pub fn read_lyrics(text: &str, front_ends: &[FrontEnd]) -> Vec<Syllable> {
    let s: Vec<char> = nfc(text).replace('’', "'").chars().collect();
    let mut out: Vec<Syllable> = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if let Some(fe) = front_ends.iter().find(|f| f.starts(c)) {
            let end = if fe.continues(c) { open_word_end(&s, i, fe) } else { delimited_word_end(&s, i, fe) };
            if end > i {
                let word: String = s[i..end].iter().collect();
                add_word(&mut out, fe.word(&word));
                i = end;
                continue;
            }
        }
        if is_phrase_punct(c) {
            if let Some(last) = out.last_mut() {
                last.phrase_end = true;
            }
        } else if is_melisma(&s, i)
            && let Some(prev) = out.last()
        {
            let syl = Syllable {
                text: "~".to_owned(),
                nucleus: prev.nucleus.clone(),
                melisma: true,
                word_end: prev.word_end,
                ..Syllable::default()
            };
            out.push(syl);
        }
        i += 1;
    }
    out
}

/// `lyricsToSyllables`'s options.
#[derive(Clone, Copy, Default)]
pub struct LyricOptions<'a> {
    pub dictionary: Option<&'a Dictionary>,
    pub allophones: Option<bool>,
    /// An accent already resolved; `None` is General American.
    pub accent: Option<&'static Accent>,
    pub reduce: bool,
    pub numbers: Option<bool>,
}

/// `lyricsToSyllables(text, opts)`. `Err` where it throws (an accent whose realization is bad).
pub fn lyrics_to_syllables(text: &str, opts: LyricOptions) -> Result<Vec<Syllable>, String> {
    let text = if opts.numbers != Some(false) { spell_out(text) } else { text.to_owned() };
    let english = FrontEnd::English(EnglishOptions { dictionary: opts.dictionary, reduce: opts.reduce });
    let mut out = read_lyrics(&text, &[english, FrontEnd::Ipa]);
    let accent = match opts.accent {
        Some(a) => a,
        None => resolve_accent(None)?,
    };
    apply_accent(&mut out, accent)?;
    if opts.allophones != Some(false) {
        apply_allophones(&mut out, accent.t, accent.l);
    }
    Ok(out)
}

fn add_word(out: &mut Vec<Syllable>, mut syllables: Vec<Syllable>) {
    if let Some(last) = syllables.last_mut() {
        last.word_end = true;
    }
    out.append(&mut syllables);
}

fn open_word_end(s: &[char], i: usize, fe: &FrontEnd) -> usize {
    let mut j = i + 1;
    while j < s.len() && fe.continues(s[j]) {
        j += 1;
    }
    j
}

fn delimited_word_end(s: &[char], i: usize, fe: &FrontEnd) -> usize {
    let mark = s[i];
    if i > 0 && wordlike(s[i - 1]) {
        return i;
    }
    if i + 1 >= s.len() || s[i + 1] == mark || is_js_space(s[i + 1]) {
        return i;
    }
    let mut j = i + 1;
    while j < s.len() && s[j] != mark && fe.continues(s[j]) {
        j += 1;
    }
    if j >= s.len() || s[j] != mark || is_js_space(s[j - 1]) {
        return i;
    }
    j + 1
}

fn is_melisma(s: &[char], i: usize) -> bool {
    let c = s[i];
    if c != '-' && c != '~' {
        return false;
    }
    let before = i == 0 || is_js_space(s[i - 1]);
    let after = i + 1 == s.len() || is_js_space(s[i + 1]);
    before && after
}
