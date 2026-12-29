//! lyrics/allophones.ts: General American's flaps and dark l (or an accent's t and l rules),
//! across a phrase of the English front end's syllables.

use super::ipa::is_vowel;
use super::types::{Segment, Syllable};

/// `TRule` (accents.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TRule {
    Flap,
    Released,
    Glottal,
    GlottalCoda,
}

/// `LRule` (accents.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LRule {
    DarkCoda,
    Clear,
    Dark,
    Vocalized,
}

/// Where a segment of a syllable is.
#[derive(Clone, Copy)]
enum Place {
    Onset(usize),
    Nucleus,
    Coda(usize),
}

#[derive(Clone, Copy)]
struct Slot {
    syl: usize,
    place: Place,
    word_end: bool,
}

fn seg<'a>(syllables: &'a mut [Syllable], s: &Slot) -> &'a mut Segment {
    let syl = &mut syllables[s.syl];
    match s.place {
        Place::Onset(k) => &mut syl.onset[k],
        Place::Nucleus => &mut syl.nucleus,
        Place::Coda(k) => &mut syl.coda[k],
    }
}

/// `applyAllophones(syllables, english, rules)`, `english` being each syllable's own flag.
pub fn apply_allophones(syllables: &mut [Syllable], t: TRule, l: LRule) {
    let mut run: Vec<Slot> = Vec::new();
    for i in 0..syllables.len() {
        let syl = &syllables[i];
        if !syl.english || syl.melisma {
            rewrite(syllables, &std::mem::take(&mut run), t, l);
            continue;
        }
        let total = syl.onset.len() + 1 + syl.coda.len();
        let places = (0..syl.onset.len())
            .map(Place::Onset)
            .chain(std::iter::once(Place::Nucleus))
            .chain((0..syl.coda.len()).map(Place::Coda));
        let word_end = syl.word_end;
        let phrase_end = syl.phrase_end;
        for (k, place) in places.enumerate() {
            run.push(Slot { syl: i, place, word_end: word_end && k == total - 1 });
        }
        if phrase_end {
            rewrite(syllables, &std::mem::take(&mut run), t, l);
        }
    }
    rewrite(syllables, &run, t, l);
}

fn ipa(syllables: &mut [Syllable], s: &Slot) -> String {
    seg(syllables, s).ipa.clone()
}

fn rewrite(syls: &mut [Syllable], segs: &[Slot], t: TRule, l: LRule) {
    if segs.is_empty() {
        return;
    }
    if t == TRule::Flap {
        let mut i = 1;
        while i + 1 < segs.len() {
            let (prev, next) = (segs[i - 1], segs[i + 1]);
            let s = ipa(syls, &segs[i]);
            let p = ipa(syls, &prev);
            let nx = seg(syls, &next).clone();
            if (s == "t" || s == "d") && (is_vowel(&p) || p == "ɹ") && is_vowel(&nx.ipa) {
                let next_stressed = nx.stress.is_some_and(|x| x != 0);
                if !next_stressed && !prev.word_end {
                    seg(syls, &segs[i]).ipa = "ɾ".to_owned();
                }
            }
            i += 1;
        }
    } else if t == TRule::Glottal || t == TRule::GlottalCoda {
        for i in 1..segs.len() {
            let s = ipa(syls, &segs[i]);
            let before = ipa(syls, &segs[i - 1]);
            if s != "t" || !(is_vowel(&before) || before == "n" || before == "l") {
                continue;
            }
            let next = segs.get(i + 1).map(|n| seg(syls, n).clone());
            let coda = match &next {
                None => t == TRule::Glottal,
                Some(n) => !is_vowel(&n.ipa) && !CLUSTERS_WITH_T.contains(&n.ipa.as_str()),
            };
            let between = t == TRule::Glottal
                && next.as_ref().is_some_and(|n| is_vowel(&n.ipa) && n.stress.is_none_or(|x| x == 0))
                && !segs[i - 1].word_end
                && is_vowel(&before);
            if coda || between {
                seg(syls, &segs[i]).ipa = "ʔ".to_owned();
            }
        }
    }
    if l == LRule::Clear {
        return;
    }
    for i in 0..segs.len() {
        if ipa(syls, &segs[i]) != "l" {
            continue;
        }
        let next_vowel = i + 1 < segs.len() && is_vowel(&ipa(syls, &segs[i + 1]));
        let coda = !next_vowel || segs[i].word_end;
        if l == LRule::Dark {
            seg(syls, &segs[i]).ipa = "ɫ".to_owned();
        } else if coda {
            seg(syls, &segs[i]).ipa = if l == LRule::Vocalized { "w" } else { "ɫ" }.to_owned();
        }
    }
}

const CLUSTERS_WITH_T: &[&str] = &["ɹ", "w", "j"];
