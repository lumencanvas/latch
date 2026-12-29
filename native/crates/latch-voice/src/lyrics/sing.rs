//! lyrics/sing.ts: sung timing, notes and syllables in, one timed phoneme span list per breath.

use super::durations::{SUNG_CONSONANT_SCALE, consonant_duration};
use super::ipa::is_vowel;
use super::types::{Segment, SpanKind, SungNote, SungPhrase, SungPitch, SungPlan, SungSpan, Syllable};
use latch_value::jsstr::units;

pub const MIN_VOWEL: f64 = 0.05;
pub const MIN_CONSONANT: f64 = 0.012;
pub const SHORTEST_VOWEL: f64 = 0.02;
const BREATH: f64 = 0.12;
const BREATH_SHARE: f64 = 0.3;
const DIPHTHONG_HOLD: f64 = 0.8;
const REST: f64 = 0.001;
const DEFAULT_VEL: f64 = 0.8;
const MAX_CONSONANT_SCALE: f64 = 4.0;
const LONGEST_NOTE: f64 = 86400.0;
const LONGEST_CONSONANT: f64 = 10.0;

/// bellows' `clamp`: NaN goes to `lo`.
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// `splitDiphthong(ipa)`.
pub fn split_diphthong(ipa: &str) -> Option<(String, String)> {
    let known = match ipa {
        "aɪ" => Some(("a", "ɪ")),
        "aʊ" => Some(("a", "ʊ")),
        "eɪ" => Some(("e", "i")),
        "oʊ" => Some(("o", "u")),
        "ɔɪ" => Some(("ɔ", "ɪ")),
        _ => None,
    };
    if let Some((a, b)) = known {
        return Some((a.to_owned(), b.to_owned()));
    }
    if units(ipa).len() != 2 {
        return None;
    }
    // `ipa[0]`, `ipa[1]`: an astral character's halves are lone surrogates, which are no vowel.
    let cs: Vec<char> = ipa.chars().collect();
    if cs.len() != 2 {
        return None;
    }
    let (a, b) = (cs[0].to_string(), cs[1].to_string());
    if is_vowel(&a) && is_vowel(&b) { Some((a, b)) } else { None }
}

fn ah() -> Syllable {
    Syllable { text: "ah".to_owned(), nucleus: Segment::stressed("ɑ", 1), word_end: true, ..Syllable::default() }
}

/// `PlanSungOptions`.
#[derive(Clone, Copy, Default)]
pub struct PlanSungOptions {
    pub consonant_scale: Option<f64>,
}

struct Placed<'a> {
    time: f64,
    len: f64,
    hz: f64,
    vel: f64,
    syl: &'a Syllable,
}

#[derive(Clone)]
struct Timed {
    ipa: String,
    dur: f64,
}

/// `planSung(notes, syllables, opts)`.
pub fn plan_sung(notes: &[SungNote], syllables: &[Syllable], opts: PlanSungOptions) -> SungPlan {
    let scale = clamp(opts.consonant_scale.unwrap_or(SUNG_CONSONANT_SCALE), 0.0, MAX_CONSONANT_SCALE);
    let fallback = [ah()];
    let lyric: &[Syllable] = if syllables.is_empty() { &fallback } else { syllables };
    let placed = place(notes, lyric);
    let n = placed.len();
    if n == 0 {
        return SungPlan { phrases: vec![], lead_in: 0.0 };
    }
    let phrase_ends: Vec<bool> = (0..n)
        .map(|k| {
            let p = &placed[k];
            k == n - 1 || p.syl.phrase_end || placed[k + 1].time - (p.time + p.len) > REST
        })
        .collect();

    let mut onset: Vec<Vec<Timed>> = Vec::with_capacity(n);
    let mut coda: Vec<Vec<Timed>> = Vec::with_capacity(n);
    let mut first = 0;
    for k in 0..n {
        if k > 0 && phrase_ends[k - 1] {
            first = k;
        }
        onset.push(if placed[k].syl.melisma { vec![] } else { timed(&placed[k].syl.onset, scale) });
        let held = !phrase_ends[k] && placed[k + 1].syl.melisma;
        coda.push(if held { vec![] } else { timed(&chain_start(&placed, k, first).coda, scale) });
    }

    let mut sound_ends = vec![0.0; n];
    for k in 0..n {
        let (time, plen, phrase_end) = (placed[k].time, placed[k].len, placed[k].syl.phrase_end);
        if !phrase_ends[k] {
            let next = placed[k + 1].time;
            fit_pair(&mut coda, &mut onset, k, next - time);
            sound_ends[k] = time.max(next - total(&onset[k + 1]));
        } else if k + 1 < n {
            let next = placed[k + 1].time;
            let room = next - time;
            let len = plen.min(room);
            let breath = if phrase_end { BREATH.min(BREATH_SHARE * len) } else { 0.0 };
            fit_pair(&mut coda, &mut onset, k, room - breath);
            fit(&mut coda[k], len);
            sound_ends[k] = time.max((time + len).min(next - total(&onset[k + 1]) - breath));
        } else {
            fit(&mut coda[k], plen);
            sound_ends[k] = time + plen;
        }
    }

    let mut phrases = Vec::new();
    let mut lead_in: f64 = 0.0;
    let mut i = 0;
    while i < n {
        let mut j = i;
        while !phrase_ends[j] {
            j += 1;
        }
        if let Some(phrase) = lay_phrase(&placed, &onset, &coda, &sound_ends, i, j) {
            lead_in = lead_in.max(placed[i].time - phrase.start);
            phrases.push(phrase);
        }
        i = j + 1;
    }
    SungPlan { phrases, lead_in }
}

/// `fit(coda[k].concat(onset[k + 1]), span)`: the concatenation shares its elements with both.
fn fit_pair(coda: &mut [Vec<Timed>], onset: &mut [Vec<Timed>], k: usize, span: f64) {
    let mut group: Vec<Timed> = coda[k].iter().chain(onset[k + 1].iter()).cloned().collect();
    fit(&mut group, span);
    let split = coda[k].len();
    for (c, g) in coda[k].iter_mut().zip(&group[..split]) {
        c.dur = g.dur;
    }
    for (c, g) in onset[k + 1].iter_mut().zip(&group[split..]) {
        c.dur = g.dur;
    }
}

fn place<'a>(notes: &[SungNote], lyric: &'a [Syllable]) -> Vec<Placed<'a>> {
    let mut valid: Vec<&SungNote> =
        notes.iter().filter(|nt| nt.time.is_finite() && nt.hz.is_finite() && nt.hz > 0.0).collect();
    valid.sort_by(|a, b| a.time.partial_cmp(&b.time).expect("finite"));
    valid
        .iter()
        .enumerate()
        .map(|(i, nt)| Placed {
            time: nt.time,
            len: clamp(nt.dur, 0.0, LONGEST_NOTE),
            hz: nt.hz,
            vel: clamp(nt.vel.unwrap_or(DEFAULT_VEL), 0.0, 1.0),
            syl: &lyric[i % lyric.len()],
        })
        .collect()
}

fn chain_start<'a>(placed: &[Placed<'a>], k: usize, first: usize) -> &'a Syllable {
    let mut b = k;
    while b > first && placed[b].syl.melisma {
        b -= 1;
    }
    placed[b].syl
}

fn timed(segs: &[Segment], scale: f64) -> Vec<Timed> {
    segs.iter()
        .map(|s| {
            let dur = match s.dur {
                Some(d) if d.is_finite() => clamp(d, 0.0, LONGEST_CONSONANT),
                _ => consonant_duration(&s.ipa) * scale,
            };
            Timed { ipa: s.ipa.clone(), dur }
        })
        .collect()
}

fn total(group: &[Timed]) -> f64 {
    let mut s = 0.0;
    for c in group {
        s += c.dur;
    }
    s
}

fn fit(group: &mut [Timed], span: f64) {
    let cons = total(group);
    let room = span - MIN_VOWEL;
    if cons <= room || cons <= 0.0 {
        return;
    }
    let ratio = js_max(0.0, room) / cons;
    let mut floored = 0.0;
    for c in group.iter_mut() {
        c.dur = js_max(js_min(c.dur, MIN_CONSONANT), c.dur * ratio);
        floored += c.dur;
    }
    let need = floored + SHORTEST_VOWEL;
    if need > span {
        let share = js_max(0.0, span) / need;
        for c in group.iter_mut() {
            c.dur *= share;
        }
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    latch_value::number::js_max(a, b)
}

fn js_min(a: f64, b: f64) -> f64 {
    latch_value::number::js_min(a, b)
}

fn lay_phrase(
    placed: &[Placed],
    onset: &[Vec<Timed>],
    coda: &[Vec<Timed>],
    sound_ends: &[f64],
    i: usize,
    j: usize,
) -> Option<SungPhrase> {
    let mut spans: Vec<SungSpan> = Vec::new();
    let beat = placed[i].time;
    let start = beat - total(&onset[i]);
    let mut pitches = vec![SungPitch { time: start, hz: placed[i].hz }];
    lay_consonants(&mut spans, &onset[i], start, beat, SpanKind::Onset);
    for k in i..=j {
        let p = &placed[k];
        let end = sound_ends[k];
        let vowel_end = js_max(p.time, end - total(&coda[k]));
        let chain_ends = k == j || !placed[k + 1].syl.melisma;
        let continues = k > i && p.syl.melisma;
        lay_nucleus(&mut spans, &p.syl.nucleus, p.time, vowel_end, chain_ends, continues);
        lay_consonants(&mut spans, &coda[k], vowel_end, end, SpanKind::Coda);
        if k < j {
            pitches.push(SungPitch { time: end, hz: placed[k + 1].hz });
            lay_consonants(&mut spans, &onset[k + 1], end, placed[k + 1].time, SpanKind::Onset);
        }
    }
    if spans.is_empty() {
        return None;
    }
    Some(SungPhrase { start: spans[0].start, end: spans[spans.len() - 1].end, vel: placed[i].vel, spans, pitches })
}

fn lay_consonants(spans: &mut Vec<SungSpan>, group: &[Timed], from: f64, to: f64, kind: SpanKind) {
    let mut t = from;
    for (g, c) in group.iter().enumerate() {
        let end = if g == group.len() - 1 { to } else { js_min(to, t + c.dur) };
        if end > t {
            spans.push(SungSpan { ipa: c.ipa.clone(), start: t, end, kind });
        }
        t = end;
    }
}

fn lay_nucleus(spans: &mut Vec<SungSpan>, nucleus: &Segment, from: f64, to: f64, chain_ends: bool, continues: bool) {
    match split_diphthong(&nucleus.ipa) {
        Some((a, b)) if chain_ends => {
            let glide = from + nucleus.hold.unwrap_or(DIPHTHONG_HOLD) * (to - from);
            lay_vowel(spans, &a, from, glide, continues);
            lay_vowel(spans, &b, glide, to, false);
        }
        Some((a, _)) => lay_vowel(spans, &a, from, to, continues),
        None => lay_vowel(spans, &nucleus.ipa, from, to, continues),
    }
}

fn lay_vowel(spans: &mut Vec<SungSpan>, ipa: &str, from: f64, to: f64, continues: bool) {
    if !(to > from) {
        return;
    }
    if let Some(prev) = spans.last_mut()
        && continues
        && prev.kind == SpanKind::Nucleus
        && prev.ipa == ipa
        && prev.end == from
    {
        prev.end = to;
        return;
    }
    spans.push(SungSpan { ipa: ipa.to_owned(), start: from, end: to, kind: SpanKind::Nucleus });
}
