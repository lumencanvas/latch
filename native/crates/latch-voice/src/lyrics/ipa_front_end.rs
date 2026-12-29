//! lyrics/ipa-front-end.ts: written IPA between slashes as a lyric.

use super::ipa::{BREAK_SYLLABLE, BREAK_WORD, PAUSE, read_ipa};
use super::syllabify::{SyllableParts, syllabify_segments, vowelless};
use super::types::{Segment, Syllable};

const SLASH: char = '/';

/// The IPA front end's `starts`.
pub fn starts(c: char) -> bool {
    c == SLASH
}

/// The IPA front end's `continues`.
pub fn continues(c: char) -> bool {
    c != SLASH && c != '\n' && c != '\r'
}

/// The IPA front end's `word`.
pub fn word(word: &str) -> Vec<Syllable> {
    ipa_to_syllables(strip_slashes(word))
}

/// `ipaToSyllables(ipa)`.
pub fn ipa_to_syllables(ipa: &str) -> Vec<Syllable> {
    let reading = read_ipa(ipa);
    let (segments, breaks) = (reading.segments, reading.breaks);
    let mut out: Vec<Syllable> = Vec::new();
    let mut chunks: Vec<Vec<Segment>> = vec![Vec::new()];
    let n = segments.len();
    for (i, seg) in segments.into_iter().enumerate() {
        if seg.ipa == PAUSE {
            if let Some(last) = out.last_mut() {
                last.phrase_end = true;
            }
            continue;
        }
        chunks.last_mut().expect("never empty").push(seg);
        if breaks[i] == BREAK_WORD || i == n - 1 {
            close_word(&chunks, &mut out);
            chunks = vec![Vec::new()];
        } else if breaks[i] == BREAK_SYLLABLE {
            chunks.push(Vec::new());
        }
    }
    out
}

fn close_word(chunks: &[Vec<Segment>], out: &mut Vec<Syllable>) {
    let mut parts = if chunks.len() > 1 { by_chunks(chunks) } else { syllabify_segments(&chunks[0]) };
    if parts.is_empty() {
        let flat: Vec<Segment> = chunks.iter().flatten().cloned().collect();
        let Some(carried) = vowelless(&flat) else { return };
        parts.push(carried);
    }
    let count = parts.len();
    for (i, p) in parts.into_iter().enumerate() {
        let text = shown(&p);
        out.push(Syllable {
            text,
            onset: p.onset,
            nucleus: p.nucleus,
            coda: p.coda,
            word_end: i == count - 1,
            ..Syllable::default()
        });
    }
}

fn by_chunks(chunks: &[Vec<Segment>]) -> Vec<SyllableParts> {
    let mut out: Vec<SyllableParts> = Vec::new();
    let mut carry: Vec<Segment> = Vec::new();
    for chunk in chunks {
        let mut parts = syllabify_segments(chunk);
        if parts.is_empty() {
            match out.last_mut() {
                Some(last) => last.coda.extend(chunk.iter().cloned()),
                None => carry.extend(chunk.iter().cloned()),
            }
            continue;
        }
        if !carry.is_empty() {
            let onset = std::mem::take(&mut parts[0].onset);
            parts[0].onset = std::mem::take(&mut carry);
            parts[0].onset.extend(onset);
        }
        out.extend(parts);
    }
    out
}

fn shown(s: &SyllableParts) -> String {
    let mut text = match s.nucleus.stress {
        Some(1) => "ˈ".to_owned(),
        Some(2) => "ˌ".to_owned(),
        _ => String::new(),
    };
    for seg in &s.onset {
        text.push_str(&seg.ipa);
    }
    text.push_str(&s.nucleus.ipa);
    for seg in &s.coda {
        text.push_str(&seg.ipa);
    }
    text
}

/// `stripSlashes(word)`, in UTF-16 units as `slice` counts (a slash is one unit either way).
fn strip_slashes(word: &str) -> &str {
    let from = usize::from(word.starts_with(SLASH));
    let to = if word.len() > from && word.ends_with(SLASH) { word.len() - 1 } else { word.len() };
    // `word.length > from`: a lone "/" has length 1 = from, so it stays as "".
    if to < from { "" } else { &word[from..to] }
}
