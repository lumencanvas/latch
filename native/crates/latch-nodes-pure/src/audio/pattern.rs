//! `note-pattern` (registry/audio/note-pattern/node.ts) and its text, a subset of Tidal's
//! mini-notation (utils/patternParser.ts):
//!
//! ```text
//! c4 e4 g4      a sequence: the items share one cycle equally
//! 60 64 67      MIDI numbers work too; a name without an octave is octave 4 (c = 60)
//! [c4 e4] g4    a group fits several items into one item's time
//! [c4,e4,g4]    commas inside brackets layer sequences: a chord
//! ~             a rest
//! c4*2          repeat within its time;  c4/2  stretch over 2 cycles
//! <c4 e4 g4>    one item per cycle, in turn
//! c4?           plays half the time
//! ```
//!
//! The text is read as JS reads it, in UTF-16 code units: the columns in its errors count them.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{is_js_space, js_max, js_min, js_round, number_to_string};

#[derive(Clone, Debug)]
pub enum Pattern {
    Note(f64),
    Rest,
    Seq(Vec<Pattern>),
    Stack(Vec<Pattern>),
    Alt(Vec<Pattern>),
    Fast(f64, Box<Pattern>),
    Slow(f64, Box<Pattern>),
    Maybe(Box<Pattern>),
}

/// One note of a cycle: its start and end within it (0–1), and whether `?` marked it.
#[derive(Clone, Copy, Debug)]
pub struct Event {
    pub start: f64,
    pub end: f64,
    pub note: f64,
    pub maybe: bool,
}

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

const MAX_LENGTH: usize = 2000;
const MAX_FACTOR: f64 = 64.0;
/// Most notes one cycle may hold: `c*64*64*64*64` would be 16.7 million and hang the app.
const MAX_EVENTS_PER_CYCLE: f64 = 4096.0;

/// `PatternError`'s message: `column <n>: <what>`.
fn error(what: impl std::fmt::Display, column: usize) -> String {
    format!("column {column}: {what}")
}

/// `/^\d+(\.\d+)?/` on `s`: the length matched.
fn decimal(s: &[u16]) -> Option<usize> {
    let digits = |from: usize| s[from..].iter().take_while(|c| (b'0' as u16..=b'9' as u16).contains(c)).count();
    let whole = digits(0);
    if whole == 0 {
        return None;
    }
    if s.get(whole) == Some(&(b'.' as u16)) {
        let frac = digits(whole + 1);
        if frac > 0 {
            return Some(whole + 1 + frac);
        }
    }
    Some(whole)
}

/// JS's `\s` for one code unit (a surrogate never is).
fn space(c: u16) -> bool {
    char::from_u32(u32::from(c)).is_some_and(is_js_space)
}

/// `noteNumber`: a note word to a MIDI number. `c4` = 60; `eb3`, `f#5`, `cs2` (s = sharp, f = flat
/// after a letter); 0–127, or none.
pub fn note_number(word: &str) -> Option<f64> {
    let in_range = |n: f64| (0.0..=127.0).contains(&n).then_some(n);
    // /^-?\d+(\.\d+)?$/
    let units: Vec<u16> = word.encode_utf16().collect();
    let body = units.strip_prefix(&[b'-' as u16]).unwrap_or(&units);
    if decimal(body) == Some(body.len()) {
        return in_range(word.parse::<f64>().ok()?);
    }
    // /^([a-gA-G])(#|b|s|f)?(-?\d+)?$/
    let mut chars = word.chars();
    let letter = chars.next()?.to_ascii_lowercase();
    let semitone = match letter {
        'c' => 0.0,
        'd' => 2.0,
        'e' => 4.0,
        'f' => 5.0,
        'g' => 7.0,
        'a' => 9.0,
        'b' => 11.0,
        _ => return None,
    };
    let rest = chars.as_str();
    let (acc, rest) = match rest.chars().next() {
        Some('#' | 's') => (1.0, &rest[1..]),
        Some('b' | 'f') => (-1.0, &rest[1..]),
        _ => (0.0, rest),
    };
    let octave = if rest.is_empty() {
        4.0
    } else {
        let digits = rest.strip_prefix('-').unwrap_or(rest);
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        rest.parse::<f64>().ok()?
    };
    in_range((octave + 1.0) * 12.0 + semitone + acc)
}

/// `maxEventsPerCycle`: the most events any one cycle can produce.
fn max_events(p: &Pattern) -> f64 {
    match p {
        Pattern::Note(_) => 1.0,
        Pattern::Rest => 0.0,
        Pattern::Seq(items) | Pattern::Stack(items) => items.iter().map(max_events).sum(),
        Pattern::Alt(items) => items.iter().map(max_events).fold(0.0, js_max),
        Pattern::Fast(n, inner) => n * max_events(inner),
        Pattern::Slow(_, inner) | Pattern::Maybe(inner) => max_events(inner),
    }
}

struct Parser<'t> {
    text: &'t [u16],
    i: usize,
}

impl Parser<'_> {
    fn col(&self) -> usize {
        self.i + 1
    }

    fn at(&self) -> Option<u16> {
        self.text.get(self.i).copied()
    }

    fn skip(&mut self) {
        while self.at().is_some_and(space) {
            self.i += 1;
        }
    }

    fn show(&self, from: usize, to: usize) -> String {
        String::from_utf16_lossy(&self.text[from..to])
    }

    /// `sequence := term+`, up to one of `closers` or the end.
    fn sequence(&mut self, closers: &[u8]) -> Result<Pattern, String> {
        let mut items = Vec::new();
        self.skip();
        while let Some(c) = self.at() {
            if closers.iter().any(|&k| u16::from(k) == c) {
                break;
            }
            items.push(self.term()?);
            self.skip();
        }
        match items.len() {
            0 => Err(error("expected a note, ~, [ or <", self.col())),
            1 => Ok(items.pop().expect("one")),
            _ => Ok(Pattern::Seq(items)),
        }
    }

    fn number(&mut self, what: &str) -> Result<f64, String> {
        let Some(len) = decimal(&self.text[self.i..]) else {
            return Err(error(format!("expected a number after {what}"), self.col()));
        };
        let word = self.show(self.i, self.i + len);
        let n: f64 = word.parse().expect("digits");
        // Digits: never NaN, so `!(n > 0)` is `n <= 0`.
        if n <= 0.0 || n > MAX_FACTOR {
            return Err(error(
                format!("{what}{word}: use a number from 1 to {}", number_to_string(MAX_FACTOR)),
                self.col(),
            ));
        }
        if n.fract() != 0.0 {
            return Err(error(format!("{what}{word}: use a whole number"), self.col()));
        }
        self.i += len;
        Ok(n)
    }

    fn term(&mut self) -> Result<Pattern, String> {
        let mut node = self.atom()?;
        loop {
            match self.at() {
                Some(0x2a) => {
                    self.i += 1;
                    node = Pattern::Fast(self.number("*")?, Box::new(node));
                }
                Some(0x2f) => {
                    self.i += 1;
                    node = Pattern::Slow(self.number("/")?, Box::new(node));
                }
                Some(0x3f) => {
                    self.i += 1;
                    node = Pattern::Maybe(Box::new(node));
                }
                _ => return Ok(node),
            }
        }
    }

    fn atom(&mut self) -> Result<Pattern, String> {
        let c = self.at().expect("a term starts before the end");
        let at = self.col();
        if c == u16::from(b'[') {
            self.i += 1;
            let mut layers = vec![self.sequence(b",]")?];
            while self.at() == Some(u16::from(b',')) {
                self.i += 1;
                layers.push(self.sequence(b",]")?);
            }
            if self.at() != Some(u16::from(b']')) {
                return Err(error("expected ]", self.col()));
            }
            self.i += 1;
            return Ok(if layers.len() == 1 { layers.pop().expect("one") } else { Pattern::Stack(layers) });
        }
        if c == u16::from(b'<') {
            self.i += 1;
            let inner = self.sequence(b">")?;
            if self.at() != Some(u16::from(b'>')) {
                return Err(error("expected >", self.col()));
            }
            self.i += 1;
            return Ok(Pattern::Alt(match inner {
                Pattern::Seq(items) => items,
                one => vec![one],
            }));
        }
        let unexpected = || error(format!("unexpected {}", String::from_utf16_lossy(&[c])), at);
        if b"]>,".iter().any(|&k| u16::from(k) == c) {
            return Err(unexpected());
        }
        // /^[^\s[\]<>,*/?]+/
        let len = self.text[self.i..]
            .iter()
            .take_while(|&&u| !space(u) && !b"[]<>,*/?".iter().any(|&k| u16::from(k) == u))
            .count();
        if len == 0 {
            return Err(unexpected());
        }
        let word = self.show(self.i, self.i + len);
        self.i += len;
        if word == "~" {
            return Ok(Pattern::Rest);
        }
        match note_number(&word) {
            Some(n) => Ok(Pattern::Note(n)),
            None => Err(error(format!("\"{word}\" isn't a note (try c4, eb3, f#5 or 60)"), at)),
        }
    }
}

/// `parsePattern`: the text's pattern, or `PatternError`'s message (with the column of the first
/// problem).
pub fn parse(text: &str) -> Result<Pattern, String> {
    let units: Vec<u16> = text.encode_utf16().collect();
    if units.len() > MAX_LENGTH {
        return Err(error(format!("too long (over {MAX_LENGTH} characters)"), MAX_LENGTH));
    }
    let mut p = Parser { text: &units, i: 0 };
    let root = p.sequence(b"")?;
    p.skip();
    if let Some(c) = p.at() {
        return Err(error(format!("unexpected {}", String::from_utf16_lossy(&[c])), p.col()));
    }
    if max_events(&root) > MAX_EVENTS_PER_CYCLE {
        return Err(error(
            format!("too many notes in one cycle (the most is {})", number_to_string(MAX_EVENTS_PER_CYCLE)),
            1,
        ));
    }
    Ok(root)
}

/// JS's `%` with a positive divisor, made non-negative: `((a % n) + n) % n`.
fn wrap(a: f64, n: f64) -> f64 {
    ((a % n) + n) % n
}

/// `query`: the events of `p` in cycle `cycle`, fitted into [start, end).
fn query(p: &Pattern, cycle: f64, start: f64, end: f64, maybe: bool, out: &mut Vec<Event>) {
    let span = end - start;
    match p {
        Pattern::Note(note) => out.push(Event { start, end, note: *note, maybe }),
        Pattern::Rest => {}
        Pattern::Seq(items) => {
            let len = items.len() as f64;
            for (k, item) in items.iter().enumerate() {
                let k = k as f64;
                query(item, cycle, start + (span * k) / len, start + (span * (k + 1.0)) / len, maybe, out);
            }
        }
        Pattern::Stack(layers) => {
            for layer in layers {
                query(layer, cycle, start, end, maybe, out);
            }
        }
        Pattern::Alt(items) => {
            let n = items.len() as f64;
            // Nested alternations advance each time this one comes back round to them.
            query(&items[wrap(cycle, n) as usize], (cycle / n).floor(), start, end, maybe, out);
        }
        Pattern::Fast(n, inner) => {
            let mut r = 0.0;
            while r < *n {
                query(inner, cycle * n + r, start + (span * r) / n, start + (span * (r + 1.0)) / n, maybe, out);
                r += 1.0;
            }
        }
        Pattern::Slow(n, inner) => {
            // This cycle shows one n-th of the inner pattern, stretched over n of our spans.
            let part = wrap(cycle, *n);
            let mut events = Vec::new();
            query(inner, (cycle / n).floor(), start - part * span, start + (n - part) * span, maybe, &mut events);
            let eps = 1e-9;
            for e in events {
                if e.start >= start - eps && e.start < end - eps {
                    out.push(Event { end: js_min(e.end, end), ..e });
                }
            }
        }
        Pattern::Maybe(inner) => query(inner, cycle, start, end, true, out),
    }
}

/// `cycleEvents`: every event of cycle `cycle`, sorted by start, then note (stably).
pub fn cycle_events(p: &Pattern, cycle: f64) -> Vec<Event> {
    let mut out = Vec::new();
    query(p, cycle, 0.0, 1.0, false, &mut out);
    out.sort_by(|a, b| {
        let by = |d: f64| {
            if d < 0.0 {
                std::cmp::Ordering::Less
            } else if d > 0.0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        };
        match by(a.start - b.start) {
            std::cmp::Ordering::Equal => by(a.note - b.note),
            o => o,
        }
    });
    out
}

/// `stepsPerCycle`: the smallest grid (up to 64) on which every onset of the first 16 cycles
/// lands; 64 when none fits exactly.
pub fn steps_per_cycle(p: &Pattern) -> f64 {
    let mut starts: Vec<f64> = Vec::new();
    for c in 0..16 {
        for e in cycle_events(p, f64::from(c)) {
            if !starts.iter().any(|s| s.to_bits() == e.start.to_bits() || (*s == 0.0 && e.start == 0.0)) {
                starts.push(e.start);
            }
        }
    }
    for k in 1..=64 {
        let k = f64::from(k);
        if starts.iter().all(|s| (s * k - js_round(s * k)).abs() < 1e-6) {
            return k;
        }
    }
    64.0
}

/// `stepEvents`: the events starting in step `step` (counting across cycles) of a `steps`-step
/// cycle, from that cycle's events.
fn step_events(events: &[Event], step: f64, steps: f64, cycle: f64) -> Vec<Event> {
    let from = (step - cycle * steps) / steps;
    let to = from + 1.0 / steps;
    let eps = 1e-9;
    events.iter().filter(|e| e.start >= from - eps && e.start < to - eps).copied().collect()
}

/// `note-pattern`: the parsed pattern (the last good one plays on while the text is mid-edit) and
/// the next step to play, counting across cycles.
pub struct NotePattern {
    text: Option<String>,
    pattern: Option<Pattern>,
    error: Option<String>,
    auto_steps: f64,
    step: f64,
    last: (Vec<f64>, f64),
    /// The current cycle's events, built once per cycle: its number and the parse it's of.
    cycle: (f64, u64, Vec<Event>),
    /// Which parse `pattern` is (`s.cycle.pattern !== pattern`).
    parses: u64,
}

impl Default for NotePattern {
    fn default() -> Self {
        Self {
            text: None,
            pattern: None,
            error: None,
            auto_steps: 1.0,
            step: 0.0,
            last: (Vec::new(), 0.0),
            cycle: (-1.0, 0, Vec::new()),
            parses: 0,
        }
    }
}

impl Node for NotePattern {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let text = ctx.str("pattern", "");
        if self.text.as_deref() != Some(text.as_str()) {
            match parse(&text) {
                Ok(p) => {
                    self.auto_steps = steps_per_cycle(&p);
                    self.pattern = Some(p);
                    self.parses += 1;
                    self.error = None;
                }
                Err(e) => self.error = Some(e),
            }
            self.text = Some(text);
        }
        let fixed = js_round(ctx.num("steps", 0.0));
        let steps = if fixed > 0.0 { js_min(64.0, fixed) } else { self.auto_steps };
        if ctx.trig("reset") {
            self.step = 0.0;
        }
        let mut fired = false;
        if ctx.trig("step")
            && let Some(pattern) = &self.pattern
        {
            let chance = js_max(0.0, js_min(1.0, ctx.num("chance", 0.5)));
            let cycle = (self.step / steps).floor();
            if self.cycle.0 != cycle || self.cycle.1 != self.parses {
                self.cycle = (cycle, self.parses, cycle_events(pattern, cycle));
            }
            let mut events = step_events(&self.cycle.2, self.step, steps, cycle);
            events.retain(|e| !e.maybe || ctx.random() < chance);
            if !events.is_empty() {
                let duration = events.iter().map(|e| (e.end - e.start) * steps).fold(f64::NEG_INFINITY, js_max);
                self.last = (events.iter().map(|e| e.note).collect(), duration);
                fired = true;
            }
            self.step += 1.0;
        }
        let playing = if self.step > 0.0 { self.step - 1.0 } else { 0.0 };
        let notes = &self.last.0;
        let note = if notes.is_empty() { 0.0 } else { notes.iter().copied().fold(f64::INFINITY, js_min) };
        Ok(outputs([
            ("note", Value::Num(note)),
            ("notes", Value::array(notes.iter().map(|n| Value::Num(*n)).collect())),
            ("velocity", Value::Num(js_max(0.0, js_min(127.0, ctx.num("velocity", 100.0))))),
            ("trigger", Value::Num(if fired { TRIGGER } else { 0.0 })),
            ("duration", Value::Num(self.last.1)),
            ("position", Value::Num(playing % steps)),
            ("cycle", Value::Num((playing / steps).floor())),
            ("error", Value::from(self.error.clone().unwrap_or_default().as_str())),
        ]))
    }
}

pub const NODES: &[latch_core::registry::Ported] = &[latch_core::registry::Ported::new::<NotePattern>("note-pattern")];
