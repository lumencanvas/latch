//! lyrics/beat.ts: beatbox patterns as text, and their timing.

use super::types::{Segment, Syllable};
use crate::data::{BEAT_LEAD_IN, MAX_BEAT_STEPS, VOCAL_BEATS};
use crate::js::{exec_group, is_js_space, split_runs, to_lower};
use crate::re;
use latch_value::jsstr::units;
use latch_value::number::{js_max, js_min, number_to_string, string_to_number};

/// `BEAT_PREFIX`.
pub const BEAT_PREFIX: &str = "beat:";

/// `BeatStep`.
#[derive(Clone, Debug, PartialEq)]
pub struct BeatStep {
    pub id: &'static str,
    pub note: Option<f64>,
    pub accent: bool,
}

/// `BeatPattern`: `None` a rest.
pub type BeatPattern = Vec<Option<BeatStep>>;

/// `vocalBeatNumber(id)`: exact, then ignoring case; -1 for none.
pub fn vocal_beat_number(id: &str) -> i64 {
    if let Some(i) = VOCAL_BEATS.iter().position(|b| b.id == id) {
        return i as i64;
    }
    let lower = to_lower(id);
    VOCAL_BEATS.iter().position(|b| to_lower(b.id) == lower).map_or(-1, |i| i as i64)
}

/// `parseBeat(text)`.
pub fn parse_beat(text: &str) -> BeatPattern {
    let mut out: BeatPattern = Vec::new();
    for raw in split_runs(text, |c| is_js_space(c) || c == '|') {
        if raw.is_empty() {
            continue;
        }
        if out.len() == MAX_BEAT_STEPS {
            break;
        }
        if raw == "." || raw == "-" {
            out.push(None);
            continue;
        }
        let mut tok = raw.to_owned();
        let mut accent = false;
        if units(&tok).len() > 1 && tok.ends_with('>') {
            accent = true;
            tok.pop();
        }
        let mut note = None;
        let pattern = re!(r"^(.+?):(-?\d*)$", "");
        if let (Some(id), Some(pitch)) = (exec_group(pattern, &tok, 1), exec_group(pattern, &tok, 2)) {
            tok = id;
            if !pitch.is_empty() && pitch != "-" {
                note = Some(js_max(0.0, js_min(127.0, string_to_number(&pitch))));
            }
        }
        let n = vocal_beat_number(&tok);
        if n <= 0 {
            out.push(None);
            continue;
        }
        out.push(Some(BeatStep { id: VOCAL_BEATS[n as usize].id, note, accent }));
    }
    out
}

/// `formatBeat(steps)`.
pub fn format_beat(steps: &[Option<BeatStep>]) -> String {
    let toks: Vec<String> = steps
        .iter()
        .map(|s| match s {
            None => ".".to_owned(),
            Some(s) => format!(
                "{}{}{}",
                s.id,
                s.note.map_or(String::new(), |n| format!(":{}", number_to_string(n))),
                if s.accent { ">" } else { "" }
            ),
        })
        .collect();
    toks.chunks(4).map(|g| g.join(" ")).collect::<Vec<_>>().join(" | ")
}

/// `BeatTiming`.
#[derive(Clone, Copy, Default)]
pub struct BeatTiming {
    pub bpm: Option<f64>,
    pub swing: Option<f64>,
    pub repeat: Option<f64>,
}

/// `beatStepSeconds(bpm)`.
pub fn beat_step_seconds(bpm: f64) -> f64 {
    60.0 / js_max(20.0, js_min(400.0, if bpm.is_finite() { bpm } else { 96.0 })) / 4.0
}

/// `BeatLine`.
pub struct BeatLine {
    pub syllables: Vec<Syllable>,
    pub durs: Vec<f64>,
    pub steps: BeatPattern,
}

/// `beatLine(pattern, opts)`.
pub fn beat_line(steps0: &[Option<BeatStep>], opts: BeatTiming) -> BeatLine {
    let repeat = js_max(1.0, js_min(64.0, opts.repeat.unwrap_or(1.0).floor()));
    let step = beat_step_seconds(opts.bpm.unwrap_or(96.0));
    let sw = opts.swing.unwrap_or(0.0);
    let swing = js_max(0.0, js_min(0.6, if sw.is_finite() { sw } else { 0.0 })) * 0.5 * step;
    let mut steps: BeatPattern = vec![None];
    let mut durs = vec![BEAT_LEAD_IN];
    let mut n = 0usize;
    let mut r = 0.0;
    while r < repeat {
        for s in steps0 {
            steps.push(s.clone());
            durs.push(step + if n.is_multiple_of(2) { swing } else { -swing });
            n += 1;
        }
        r += 1.0;
    }
    let syllables = steps
        .iter()
        .map(|s| {
            let id = s.as_ref().map_or(".", |s| s.id);
            let accent = s.as_ref().is_some_and(|s| s.accent);
            Syllable {
                text: id.to_owned(),
                nucleus: Segment::new(format!("{BEAT_PREFIX}{id}{}", if accent { ">" } else { "" })),
                word_end: true,
                ..Syllable::default()
            }
        })
        .collect();
    BeatLine { syllables, durs, steps }
}
