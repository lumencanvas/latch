//! sing.ts: a sung plan as kernel events, one note per phrase with Param events inside it.

use crate::lyrics::beat::BEAT_PREFIX;
use crate::lyrics::types::{SpanKind, SungPhrase, SungPlan};
use crate::vocal::{
    VOCAL_DEFAULT_PHONEME, beat_token_index, is_beat, is_vowel_index, release_aspirated, release_vot,
    vocal_phoneme_index,
};
use latch_value::math::log2;
use latch_value::number::{js_max, js_min};

const VOICING_LAG: f64 = 0.01;
const MIN_CLOSURE: f64 = 0.02;

/// bellows' `EventKind`.
pub const NOTE_ON: f64 = 0.0;
pub const NOTE_OFF: f64 = 1.0;
pub const PARAM: f64 = 2.0;

/// A `KernelEvent`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KernelEvent {
    pub time: f64,
    pub kind: f64,
    pub target: f64,
    pub a: f64,
    pub b: f64,
    pub c: f64,
}

/// `SungWindow`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SungWindow {
    pub start: f64,
    pub end: f64,
    pub resets: bool,
}

/// `SungEventOptions`.
#[derive(Clone, Debug, Default)]
pub struct SungEventOptions {
    pub channel: f64,
    pub phoneme_param: f64,
    pub bend_param: f64,
    pub next_phoneme_param: Option<f64>,
    pub next_in_param: Option<f64>,
    pub plan_lead: Option<f64>,
    pub bend_lead: Option<f64>,
    pub first_note_id: Option<f64>,
    pub rest_phoneme: Option<f64>,
    pub rest_bend: Option<f64>,
    pub busy: Vec<SungWindow>,
    pub not_before: Option<f64>,
}

/// `SungEvents`.
#[derive(Clone, Debug, Default)]
pub struct SungEvents {
    pub events: Vec<KernelEvent>,
    pub unknown: Vec<String>,
    pub windows: Vec<SungWindow>,
    pub lead_in: f64,
    pub trimmed: f64,
}

/// `sungEvents(plan, opts)`.
pub fn sung_events(plan: &SungPlan, opts: &SungEventOptions) -> SungEvents {
    let mut result = SungEvents::default();
    let mut busy = opts.busy.clone();
    latch_value::sort::sort_by(&mut busy, |a, b| a.start - b.start);
    let first = opts.first_note_id.unwrap_or(1.0);
    for (k, phrase) in plan.phrases.iter().enumerate() {
        phrase_events(phrase, first + k as f64, opts, &mut busy, &mut result);
    }
    result
}

fn valid_hz(hz: f64) -> bool {
    hz > 0.0 && hz.is_finite()
}

/// JavaScript's `x || y` on numbers: 0, -0 and NaN are false.
fn or(x: f64, y: impl FnOnce() -> f64) -> f64 {
    if x != 0.0 && !x.is_nan() { x } else { y() }
}

fn phrase_events(
    phrase: &SungPhrase,
    note_id: f64,
    opts: &SungEventOptions,
    busy: &mut Vec<SungWindow>,
    result: &mut SungEvents,
) {
    if phrase.spans.is_empty() || phrase.pitches.is_empty() {
        return;
    }
    if !valid_hz(phrase.pitches[0].hz) {
        return;
    }
    let ch = opts.channel;
    let param =
        |time: f64, index: f64, value: f64| KernelEvent { time, kind: PARAM, target: ch, a: index, b: value, c: 0.0 };
    let silence = vocal_phoneme_index("_");

    let mut times: Vec<f64> = Vec::new();
    let mut sounds: Vec<i64> = Vec::new();
    let mut sound = silence;
    for (s, span) in phrase.spans.iter().enumerate() {
        let idx = if span.ipa.starts_with(BEAT_PREFIX) {
            beat_token_index(&span.ipa)
        } else {
            vocal_phoneme_index(&span.ipa)
        };
        if idx < 0 && !result.unknown.contains(&span.ipa) {
            result.unknown.push(span.ipa.clone());
        }
        if s == 0 {
            sound = if idx < 0 { silence } else { idx };
        } else if idx < 0 || (idx == sound && !is_beat(idx)) {
            continue;
        } else {
            sound = idx;
        }
        times.push(if s == 0 { phrase.start } else { span.start });
        sounds.push(sound);
    }

    let mut k = 0;
    while k + 1 < sounds.len() {
        let next = sounds[k + 1];
        let prev = if k > 0 { sounds[k - 1] } else { -1 };
        if is_vowel_index(next) && release_aspirated(sounds[k], prev) {
            let lead = release_vot(sounds[k], prev, next) + VOICING_LAG;
            let floor = if k > 0 {
                (times[k - 1] + times[k]) / 2.0
            } else {
                js_min(times[0], opening_floor(busy, times[0], opts.not_before.unwrap_or(f64::NEG_INFINITY)))
            };
            let stop = js_max(times[k] - lead, floor);
            let beat = times[k + 1];
            times[k] = stop;
            times[k + 1] = js_min(beat, js_max(stop + MIN_CLOSURE, beat - lead));
        }
        k += 1;
    }

    let start0 = times[0];
    let end0 = phrase.end;
    let mut start = start0;
    for w in busy.iter() {
        if w.start <= start && w.end > start {
            start = w.end;
        }
    }
    let mut end = end0;
    let mut meets = false;
    for w in busy.iter() {
        if w.start >= start && w.start <= end {
            end = w.start;
            meets = true;
            break;
        }
    }
    if !(end > start) {
        result.trimmed += end0 - start0;
        return;
    }
    result.trimmed += start - start0 + (end0 - end);

    let mut open = 0;
    while open + 1 < times.len() && times[open + 1] <= start {
        open += 1;
    }
    let mut p0 = 0;
    while p0 + 1 < phrase.pitches.len() && phrase.pitches[p0 + 1].time <= start {
        p0 += 1;
    }
    let mut open_hz = phrase.pitches[p0].hz;
    if !valid_hz(open_hz) {
        open_hz = phrase.pitches[0].hz;
    }

    let mut inner: Vec<(f64, f64, KernelEvent)> = Vec::new();
    for k in open + 1..times.len() {
        if times[k] < end {
            inner.push((times[k], 0.0, param(times[k], opts.phoneme_param, sounds[k] as f64)));
        }
    }
    let lead = match opts.bend_lead {
        Some(l) if l > 0.0 => l,
        _ => 0.0,
    };
    let mut bend = 0.0;
    for p in p0 + 1..phrase.pitches.len() {
        let t = phrase.pitches[p].time;
        if t >= end {
            break;
        }
        let st = 12.0 * log2(phrase.pitches[p].hz / open_hz);
        if st == bend || !st.is_finite() {
            continue;
        }
        bend = st;
        let floor = if p == p0 + 1 { phrase.pitches[p0].time + 0.5 * (t - phrase.pitches[p0].time) } else { start };
        let at = js_max(js_max(start, floor), t - lead);
        inner.push((at, 1.0, param(at, opts.bend_param, st)));
    }
    let ahead = match opts.plan_lead {
        Some(l) if l > 0.0 => l,
        _ => 0.0,
    };
    if ahead > 0.0
        && let (Some(next_phoneme), Some(next_in)) = (opts.next_phoneme_param, opts.next_in_param)
    {
        for k in open + 1..times.len() {
            if !(times[k] < end) {
                continue;
            }
            let at = js_max(start, times[k] - ahead);
            inner.push((at, 2.0, param(at, next_in, times[k] - at)));
            inner.push((at, 2.0, param(at, next_phoneme, sounds[k] as f64)));
        }
    }
    let mut order: Vec<usize> = (0..inner.len()).collect();
    latch_value::sort::sort_by(&mut order, |&a, &b| {
        or(inner[a].0 - inner[b].0, || or(inner[a].1 - inner[b].1, || a as f64 - b as f64))
    });

    let out = &mut result.events;
    out.push(param(start, opts.bend_param, 0.0));
    out.push(param(start, opts.phoneme_param, sounds[open] as f64));
    out.push(KernelEvent { time: start, kind: NOTE_ON, target: ch, a: note_id, b: open_hz, c: phrase.vel });
    for i in order {
        out.push(inner[i].2);
    }
    out.push(KernelEvent {
        time: if meets { end - 1e-9 } else { end },
        kind: NOTE_OFF,
        target: ch,
        a: note_id,
        b: 0.0,
        c: 0.0,
    });
    if !meets {
        out.push(param(end, opts.bend_param, opts.rest_bend.unwrap_or(0.0)));
        out.push(param(end, opts.phoneme_param, opts.rest_phoneme.unwrap_or(VOCAL_DEFAULT_PHONEME)));
    }

    let window = SungWindow { start, end, resets: !meets };
    result.windows.push(window);
    let mut at = busy.len();
    while at > 0 && busy[at - 1].start > start {
        at -= 1;
    }
    busy.insert(at, window);

    let beat = phrase.spans.iter().find(|s| s.kind == SpanKind::Nucleus).map_or(phrase.start, |s| s.start);
    if beat - start > result.lead_in {
        result.lead_in = beat - start;
    }
}

fn opening_floor(busy: &[SungWindow], t: f64, not_before: f64) -> f64 {
    let mut floor = not_before;
    for w in busy {
        if w.start <= t && w.end > floor {
            floor = w.end;
        }
    }
    floor
}
