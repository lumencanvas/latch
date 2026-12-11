//! `cue-list`: src/renderer/registry/timing/cue-list/node.ts and its logic.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::number::{is_js_space, js_round, js_trim, to_number};
use latch_value::{Value, strict_eq};

const EXAMPLE: &str =
    "# time  name  value\n0:00.0  intro  0.2\n0:04.0  build  0.6\n0:08.0  drop   1\n0:12.0  calm   0.1";

#[derive(Clone)]
struct Cue {
    /// Seconds from the start.
    time: f64,
    name: String,
    /// A number when the value reads as one, else the text; null when the line has none.
    value: Value,
}

/// `parseTime`: "1:02.5", "62.5", "1:00:00" in seconds; NaN unless it matches
/// `/^\d+(:\d{1,2})*(\.\d+)?$/`.
fn parse_time(t: &str) -> f64 {
    let b = t.as_bytes();
    let digits = |mut i: usize, max: usize| {
        let start = i;
        while i < b.len() && i - start < max && b[i].is_ascii_digit() {
            i += 1;
        }
        i
    };
    let mut i = digits(0, usize::MAX);
    if i == 0 {
        return f64::NAN;
    }
    while i < b.len() && b[i] == b':' {
        let j = digits(i + 1, 2);
        if j == i + 1 {
            return f64::NAN;
        }
        i = j;
    }
    if i < b.len() && b[i] == b'.' {
        let j = digits(i + 1, usize::MAX);
        if j == i + 1 {
            return f64::NAN;
        }
        i = j;
    }
    if i != b.len() {
        return f64::NAN;
    }
    t.split(':').fold(0.0, |acc, part| acc * 60.0 + latch_value::number::parse_float(part))
}

/// `parseCues`: one cue per line (`time  name  value`), `#` lines and blanks skipped, bad times
/// reported; sorted by time.
fn parse_cues(text: &str) -> (Vec<Cue>, Vec<String>) {
    let (mut cues, mut errors) = (Vec::new(), Vec::new());
    // `split(/\r?\n/)`: a `\r` before the `\n` goes with the trim.
    for (i, line) in text.split('\n').enumerate() {
        let trimmed = js_trim(line);
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split(is_js_space).filter(|p| !p.is_empty());
        let time_text = parts.next().unwrap_or("");
        let name = parts.next().unwrap_or("").to_owned();
        let time = parse_time(time_text);
        if !time.is_finite() {
            errors.push(format!("line {}: \"{time_text}\" isn't a time (use 0:05.0 or 5)", i + 1));
            continue;
        }
        let raw = parts.collect::<Vec<_>>().join(" ");
        let num = to_number(&Value::Str(raw.clone()));
        let value = if raw.is_empty() {
            Value::Null
        } else if num.is_finite() {
            Value::Num(num)
        } else {
            Value::Str(raw)
        };
        cues.push(Cue { time, name, value });
    }
    cues.sort_by(|a, b| a.time.partial_cmp(&b.time).expect("finite"));
    (cues, errors)
}

/// `cueAt`: the last cue at or before `t`, or -1 before the first.
fn cue_at(cues: &[Cue], t: f64) -> i64 {
    let (mut lo, mut hi, mut found) = (0i64, cues.len() as i64 - 1, -1i64);
    while lo <= hi {
        let mid = (lo + hi) >> 1;
        if cues[mid as usize].time <= t {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    found
}

struct Playhead {
    playing: bool,
    /// Played (or jumped) at least once: before that, no cue is current.
    started: bool,
    /// The clock reading (ms) the list's 0:00 corresponds to, while playing.
    start_ms: f64,
    /// Where it is, in seconds (held while stopped).
    position: f64,
    index: i64,
    text: String,
    cues: Vec<Cue>,
    errors: Vec<String>,
    /// The last Go to value: a jump happens when it changes.
    last_goto: Value,
}

#[derive(Default)]
pub struct CueList {
    state: Option<Playhead>,
}

impl Node for CueList {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.performance_now();
        let text = ctx.str("cues", EXAMPLE);
        match &mut self.state {
            None => {
                let (cues, errors) = parse_cues(&text);
                let autoplay = ctx.bool("autoplay", false);
                self.state = Some(Playhead {
                    playing: autoplay,
                    started: autoplay,
                    start_ms: now,
                    position: 0.0,
                    index: -1,
                    text,
                    cues,
                    errors,
                    last_goto: Value::Undefined,
                });
            }
            Some(s) if s.text != text => {
                (s.cues, s.errors) = parse_cues(&text);
                s.text = text;
            }
            Some(_) => {}
        }
        let s = self.state.as_mut().expect("set");
        if ctx.trig("stop") && s.playing {
            s.position = (now - s.start_ms) / 1000.0;
            s.playing = false;
        }
        if ctx.trig("play") && !s.playing {
            // Resume where it stopped, or from the start once it has played to the end.
            let last = s.cues.last().map_or(0.0, |c| c.time);
            if s.position >= last
                && s.index == s.cues.len() as i64 - 1
                && !s.cues.is_empty()
                && !ctx.bool("loop", false)
            {
                s.position = 0.0;
            }
            s.start_ms = now - s.position * 1000.0;
            s.playing = true;
            s.started = true;
        }
        let goto = ctx.input("goto");
        let mut jumped = false;
        // `!==`: a list or object counts as the same only when it is the same shared value.
        if !goto.is_nullish() && !strict_eq(goto, &s.last_goto) {
            let i = match goto {
                Value::Num(n) => js_round(*n),
                other => {
                    let name = latch_value::number::to_js_string(other);
                    s.cues.iter().position(|c| c.name == name).map_or(-1.0, |p| p as f64)
                }
            };
            if i >= 0.0 && i < s.cues.len() as f64 {
                s.position = s.cues[i as usize].time;
                s.start_ms = now - s.position * 1000.0;
                s.started = true;
                jumped = true;
            }
        }
        s.last_goto = goto.clone();
        let mut t = if s.playing { (now - s.start_ms) / 1000.0 } else { s.position };
        let length = ctx.num("length", 0.0);
        let end = if length > 0.0 { length } else { s.cues.last().map_or(0.0, |c| c.time) };
        if s.playing && ctx.bool("loop", false) && end > 0.0 && t >= end {
            t %= end;
            s.start_ms = now - t * 1000.0;
            s.index = -1; // the first cue fires again
        }
        if s.playing {
            s.position = t;
        }
        let index = if s.started { cue_at(&s.cues, t) } else { -1 };
        // Cues fire as the playhead reaches them, or on a jump; never while sitting stopped.
        let fired = index >= 0 && ((s.playing && index != s.index) || jumped);
        s.index = index;
        let cue = (index >= 0).then(|| &s.cues[index as usize]);
        Ok(outputs([
            ("value", cue.map_or(Value::Null, |c| c.value.clone())),
            ("cue", Value::Str(cue.map_or(String::new(), |c| c.name.clone()))),
            ("index", Value::Num(index as f64)),
            ("fired", Value::Num(if fired { 1.0 } else { 0.0 })),
            ("time", Value::Num(t)),
            ("playing", Value::Bool(s.playing)),
            ("_error", if s.errors.is_empty() { Value::Null } else { Value::Str(s.errors.join("; ")) }),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CueList>("cue-list")];
