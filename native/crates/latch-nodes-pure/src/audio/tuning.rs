//! bellowsjs's tunings (its `Tuning`, and `parseScl`/`parseKbm`/`tuningFromScala` for Scala
//! files) and `bellows-tuning` (registry/audio/bellows-tuning/node.ts), which sets the shared
//! kernel's: every note a bellows instrument plays goes through it.

use super::Audio;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::math::log2;
use latch_value::number::{is_js_space, js_max, js_min, js_pow, js_round, js_trim, number_to_string, to_number};

/// A tuning: cents of each degree above the reference note, repeating every period.
#[derive(Clone, Debug, PartialEq)]
pub struct Tuning {
    degree_cents: Vec<f64>,
    period_cents: f64,
    ref_freq: f64,
    ref_index: f64,
}

impl Tuning {
    /// `new Tuning(degreeCents, periodCents, refFreq, refIndex)`, checked as bellowsjs checks it.
    fn new(degree_cents: Vec<f64>, period_cents: f64, ref_freq: f64, ref_index: f64) -> Result<Self, String> {
        if degree_cents.is_empty() {
            return Err("Tuning: needs at least one degree".into());
        }
        if !period_cents.is_finite() || period_cents <= 0.0 {
            return Err("Tuning: period must span a positive number of cents".into());
        }
        if !ref_freq.is_finite() || ref_freq <= 0.0 {
            return Err("Tuning: reference frequency must be positive".into());
        }
        if !(ref_index.is_finite() && ref_index.trunc() == ref_index) {
            return Err("Tuning: reference index must be an integer".into());
        }
        if degree_cents.iter().any(|c| c.is_infinite()) {
            return Err("Tuning: degree cents must be finite or NaN".into());
        }
        Ok(Self { degree_cents, period_cents, ref_freq, ref_index })
    }

    /// `Tuning.edo(n, refFreq, refIndex)`: equal divisions of the octave.
    pub fn edo(n: f64, ref_freq: f64, ref_index: f64) -> Result<Self, String> {
        if !(n.is_finite() && n.trunc() == n) || n < 1.0 {
            return Err("Tuning.edo: n must be a positive integer".into());
        }
        let cents = (0..n as usize).map(|k| 1200.0 * k as f64 / n).collect();
        Self::new(cents, 1200.0, ref_freq, ref_index)
    }

    /// `Tuning.default12`: 12-EDO, A4 = 440 at index 69.
    pub fn default12() -> Self {
        Self::edo(12.0, 440.0, 69.0).expect("12-EDO")
    }

    /// `Tuning.ji(ratios, baseFreq, baseIndex, period)`: just intonation from frequency ratios.
    pub fn ji(ratios: &[f64], base_freq: f64, base_index: f64, period: f64) -> Result<Self, String> {
        if ratios.is_empty() {
            return Err("Tuning.ji: needs at least one ratio".into());
        }
        if period <= 1.0 || period.is_nan() {
            return Err("Tuning.ji: period ratio must be greater than 1".into());
        }
        let mut cents = Vec::with_capacity(ratios.len());
        for &r in ratios {
            if !r.is_finite() || r <= 0.0 {
                return Err("Tuning.ji: ratios must be positive".into());
            }
            cents.push(1200.0 * log2(r));
        }
        Self::new(cents, 1200.0 * log2(period), base_freq, base_index)
    }

    /// `centsAt(index)`: a degree that isn't an index of the table (a huge note, where the
    /// remainder is lost) reads `undefined`, so NaN.
    fn cents_at(&self, t: f64) -> f64 {
        let size = self.degree_cents.len() as f64;
        let e = t - self.ref_index;
        let s = (e / size).floor();
        let i = e - s * size;
        let degree = if (0.0..size).contains(&i) && i.trunc() == i { self.degree_cents[i as usize] } else { f64::NAN };
        s * self.period_cents + degree
    }

    /// `centsOf(index)`: fractional indices interpolate in cents.
    pub fn cents_of(&self, t: f64) -> f64 {
        if t.is_finite() && t.trunc() == t {
            return self.cents_at(t);
        }
        let e = t.floor();
        let s = t - e;
        let i = self.cents_at(e);
        i + s * (self.cents_at(e + 1.0) - i)
    }

    /// `freqOf(index)`: NaN for unmapped indices.
    pub fn freq_of(&self, t: f64) -> f64 {
        self.ref_freq * js_pow(2.0, self.cents_of(t) / 1200.0)
    }
}

/// `ms`: a comment line.
fn comment(line: &str) -> bool {
    line.trim_start_matches(is_js_space).starts_with('!')
}

/// `pe`: the first word (`split(/\s+/)[0]`) of a trimmed line.
fn first_word(line: &str) -> &str {
    line.split(is_js_space).next().unwrap_or("")
}

/// `Un`: the file's lines, read past comments.
struct Lines<'a> {
    lines: Vec<&'a str>,
    i: usize,
}

impl<'a> Lines<'a> {
    fn new(text: &'a str) -> Self {
        // split(/\r?\n/)
        Self { lines: text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect(), i: 0 }
    }

    /// `nextRaw`: the next line that isn't a comment, blank allowed.
    fn next_raw(&mut self, what: &str) -> Result<&'a str, String> {
        while self.i < self.lines.len() {
            let l = self.lines[self.i];
            self.i += 1;
            if !comment(l) {
                return Ok(l);
            }
        }
        Err(format!("unexpected end of file, expected {what}"))
    }

    /// `next`: the next line that is neither comment nor blank, trimmed.
    fn next(&mut self, what: &str) -> Result<&'a str, String> {
        while self.i < self.lines.len() {
            let l = self.lines[self.i];
            self.i += 1;
            if !(comment(l) || js_trim(l).is_empty()) {
                return Ok(js_trim(l));
            }
        }
        Err(format!("unexpected end of file, expected {what}"))
    }
}

/// `Vm`: a pitch line, in cents (a value with a point) or as a ratio (`a/b` or `a`).
fn pitch(line: &str) -> Result<f64, String> {
    let t = first_word(line);
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if t.contains('.') {
        // /^[+-]?(\d+\.\d*|\.\d+)$/
        let body = t.strip_prefix(['+', '-']).unwrap_or(t);
        let (whole, frac) = body.split_once('.').expect("has a point");
        let ok = (digits(whole) && (frac.is_empty() || digits(frac))) || (whole.is_empty() && digits(frac));
        if !ok {
            return Err(format!("scl: invalid cents value \"{line}\""));
        }
        return Ok(to_number(&Value::from(t)));
    }
    // /^(\d+)(?:\/(\d+))?$/
    let (a, b) = match t.split_once('/') {
        Some((a, b)) => (a, Some(b)),
        None => (t, None),
    };
    if !digits(a) || b.is_some_and(|b| !digits(b)) {
        return Err(format!("scl: cannot parse pitch \"{line}\""));
    }
    let s: f64 = a.parse().expect("digits");
    let i: f64 = b.map_or(1.0, |b| b.parse().expect("digits"));
    if s <= 0.0 || i <= 0.0 {
        return Err(format!("scl: invalid ratio \"{line}\""));
    }
    Ok(1200.0 * log2(s / i))
}

/// A Scala scale: its description and the cents of each note (the last its period).
pub struct Scl {
    pub description: String,
    notes: Vec<f64>,
}

/// `parseScl`.
pub fn parse_scl(text: &str) -> Result<Scl, String> {
    let mut lines = Lines::new(text);
    let description = js_trim(lines.next_raw("description")?).to_owned();
    let count_line = lines.next("note count")?;
    let count = to_number(&Value::from(first_word(count_line)));
    if !(count.is_finite() && count.trunc() == count) || count < 0.0 {
        return Err(format!("scl: invalid note count \"{count_line}\""));
    }
    // `new Array(count)`.
    if count > 4_294_967_295.0 {
        return Err("Invalid array length".into());
    }
    let mut notes = Vec::new();
    for r in 0..count as u64 {
        let line = lines
            .next("a pitch value")
            .map_err(|_| format!("scl: expected {} pitches, found {r}", number_to_string(count)))?;
        notes.push(pitch(line)?);
    }
    Ok(Scl { description, notes })
}

/// `la`: the cents of degree `t`, whole periods included.
fn degree_cents(scl: &Scl, t: f64) -> f64 {
    let e = scl.notes.len() as f64;
    let period = scl.notes[scl.notes.len() - 1];
    let i = (t / e).floor();
    let n = t - i * e;
    i * period + if n == 0.0 { 0.0 } else { scl.notes[n as usize - 1] }
}

/// `tuningFromScala(scl, parseKbm(...))` for the keyboard map the node writes: none (`0` map
/// size), the scale's 1/1 on `base` sounding `ref_line` Hz (the frequency as written).
fn from_scala(scl: &Scl, base: f64, ref_line: &str) -> Result<Tuning, String> {
    // parseKbm: only the reference frequency can be wrong.
    let ref_freq = to_number(&Value::from(first_word(ref_line)));
    if !ref_freq.is_finite() || ref_freq <= 0.0 {
        return Err(format!("kbm: invalid reference frequency \"{ref_line}\""));
    }
    if scl.notes.is_empty() {
        return Err("scala: scale has no notes".into());
    }
    let period = scl.notes[scl.notes.len() - 1];
    if period <= 0.0 || period.is_nan() {
        return Err("scala: period must be positive".into());
    }
    let size = scl.notes.len() as f64;
    let octave = degree_cents(scl, size);
    if octave <= 0.0 || octave.is_nan() {
        return Err(format!("scala: formal octave of {} degrees spans no cents", number_to_string(size)));
    }
    let cents: Vec<f64> = (0..scl.notes.len()).map(|u| degree_cents(scl, u as f64)).collect();
    // The reference note is the middle note: no periods up (`m * h`, NaN for an infinite one),
    // then the table's first.
    let f = 0.0 * octave + cents[0];
    if !f.is_finite() {
        return Err(format!("scala: reference note {} is not mapped", number_to_string(base)));
    }
    let d = ref_freq * js_pow(2.0, -f / 1200.0);
    Tuning::new(cents, octave, d, base)
}

const ROOTS: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/// 5-limit just intonation, 12 notes per octave from the root (so a keyboard still maps).
const JI_12: [f64; 12] = [
    1.0,
    16.0 / 15.0,
    9.0 / 8.0,
    6.0 / 5.0,
    5.0 / 4.0,
    4.0 / 3.0,
    45.0 / 32.0,
    3.0 / 2.0,
    8.0 / 5.0,
    5.0 / 3.0,
    9.0 / 5.0,
    15.0 / 8.0,
];

fn midi_hz(m: f64, reference: f64) -> f64 {
    reference * js_pow(2.0, (m - 69.0) / 12.0)
}

/// `bellows-tuning`: a tuning built when its settings change, put on the shared kernel once per
/// kernel (generation), and a note's frequency and cents through it.
#[derive(Default)]
pub struct BellowsTuning {
    sig: String,
    tuning: Option<Tuning>,
    name: String,
    error: String,
}

impl BellowsTuning {
    fn build(
        &mut self,
        mode: &str,
        reference: f64,
        edo: f64,
        root: usize,
        scl: &str,
    ) -> Result<(Tuning, String), String> {
        let base = 60.0 + root as f64;
        match mode {
            "12" => Ok((Tuning::edo(12.0, reference, 69.0)?, "12-TET".into())),
            "ji" => Ok((
                Tuning::ji(&JI_12, midi_hz(base, reference), base, 2.0)?,
                format!("Just intonation on {}", ROOTS[root]),
            )),
            "scala" => {
                if js_trim(scl).is_empty() {
                    return Err("Paste a .scl file to use a Scala tuning".into());
                }
                let file = parse_scl(scl)?;
                // Its 1/1 on the root key at its 12-TET pitch.
                let tuning = from_scala(&file, base, &number_to_string(midi_hz(base, reference)))?;
                let name = if file.description.is_empty() { "Scala tuning".into() } else { file.description };
                Ok((tuning, name))
            }
            _ => Ok((Tuning::edo(edo, reference, 69.0)?, format!("{}-EDO", number_to_string(edo)))),
        }
    }
}

impl Node for BellowsTuning {
    /// `tuningState`'s own goes on Stop and delete (the kernel's is the manager's to reset).
    fn dispose(&mut self, _net: &mut dyn latch_core::net::Net) {
        *self = Self::default();
    }

    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mode = ctx.str("mode", "edo");
        let reference = js_max(380.0, js_min(480.0, ctx.num("reference", 440.0)));
        let edo = js_max(5.0, js_min(72.0, js_round(ctx.num("edo", 19.0))));
        let root_name = ctx.str("root", "C");
        let root = ROOTS.iter().position(|r| *r == root_name).unwrap_or(0);
        let scl = ctx.str("scl", "");
        let sig = format!(
            "{mode}|{}|{}|{root}|{}",
            number_to_string(reference),
            number_to_string(edo),
            if mode == "scala" { scl.as_str() } else { "" }
        );
        let id = ctx.node_id.to_owned();
        let note = ctx.num("note", 69.0);
        let changed = self.sig != sig;
        if changed {
            self.sig = sig;
            self.error.clear();
            match self.build(&mode, reference, edo, root, &scl) {
                Ok((t, name)) => {
                    self.tuning = Some(t);
                    self.name = name;
                }
                Err(e) => {
                    self.tuning = None;
                    self.error = e;
                }
            }
        }
        let state = ctx.shared::<Audio>();
        if changed {
            state.bellows.tuning_unapplied(&id);
        }
        if let Some(t) = &self.tuning {
            state.bellows.apply_tuning(&id, t);
        }
        let (hz, cents) = match &self.tuning {
            Some(t) => {
                let hz = t.freq_of(note);
                let cents = if hz.is_finite() && hz > 0.0 { 1200.0 * log2(hz / midi_hz(note, reference)) } else { 0.0 };
                (hz, cents)
            }
            None => (0.0, 0.0),
        };
        Ok(outputs([
            ("hz", Value::Num(hz)),
            ("cents", Value::Num(cents)),
            ("name", Value::from(self.name.as_str())),
            ("error", Value::from(self.error.as_str())),
        ]))
    }
}

/// Its frequencies go through `Math.pow` (V8 takes it from the platform's libm), and the cents
/// are the log of their ratio to 12-TET: near 1, a last-bit difference in either comes out a
/// hundred ulps on (about 1e-13 of a cent), so the cents are held to a fraction, not ulps.
pub const NODES: &[Ported] = &[Ported::new::<BellowsTuning>("bellows-tuning").parity(Parity::Relative(1e-12))];
