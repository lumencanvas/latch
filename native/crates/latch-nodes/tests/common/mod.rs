//! Shared by the replay tests (each test crate uses part of it).
#![allow(dead_code)]

pub mod agents;
pub mod ai;
pub mod decks;
pub mod ffmpeg;
pub mod files;
pub mod live2d;
pub mod mediapipe;
pub mod net;
pub mod recorder;

use latch_value::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Whether missing vectors may skip the replay: only when `LATCH_VECTORS_SKIP` is set. A replay
/// that passes by finding nothing to compare is the worst kind of green (cargo-mutants copies the
/// tree without the gitignored vectors, and every mutant then "passed").
pub fn skip_allowed() -> bool {
    std::env::var_os("LATCH_VECTORS_SKIP").is_some()
}

/// The vectors directory: `$LATCH_VECTORS`, else `native/vectors`. Missing, it fails the test,
/// unless [`skip_allowed`].
pub fn vectors_dir() -> Option<PathBuf> {
    let dir = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    if dir.is_dir() {
        return Some(dir);
    }
    assert!(
        skip_allowed(),
        "no vectors at {0}: run `LATCH_VECTORS={0} npm run test:unit` first (or set LATCH_VECTORS_SKIP=1)",
        dir.display()
    );
    eprintln!("skipped: no vectors at {} (LATCH_VECTORS_SKIP is set)", dir.display());
    None
}

/// `run` for each of `items`, a core to each, and what each gave, in the items' order. One that
/// panics fails the test.
pub fn side_by_side<T: Sync, R: Send>(items: &[T], run: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let work = || {
        let taken = || {
            let i = next.fetch_add(1, Ordering::Relaxed);
            items.get(i).map(|item| (i, item))
        };
        std::iter::from_fn(taken).map(|(i, item)| (i, run(item))).collect::<Vec<_>>()
    };
    let cores = std::thread::available_parallelism().map_or(1, usize::from);
    let mut done: Vec<(usize, R)> = std::thread::scope(|s| {
        let threads: Vec<_> = (0..cores.min(items.len())).map(|_| s.spawn(work)).collect();
        threads.into_iter().flat_map(|t| t.join().expect("a replay panicked: its message is above")).collect()
    });
    done.sort_by_key(|(i, _)| *i);
    done.into_iter().map(|(_, r)| r).collect()
}

pub enum Cmp {
    Exact,
    /// Numbers within the node's ulp allowance; the largest distance seen.
    Ulps(u64),
    Diff,
}

/// Distance in ulps between two finite numbers of the same sign; `None` otherwise.
fn ulp_distance(a: f64, b: f64) -> Option<u64> {
    if !a.is_finite() || !b.is_finite() || a.is_sign_negative() != b.is_sign_negative() {
        return None;
    }
    Some((a.to_bits() as i64 - b.to_bits() as i64).unsigned_abs())
}

/// A recorded buffer of floats too long to write out (`f32:<length>:<hash>`) against a native one:
/// the same length and hash, as `numbers` in threeDescribe.ts hashes them.
fn hashed_f32(expected: &str, got: &[f32]) -> Option<Cmp> {
    let rest = expected.strip_prefix("f32:")?;
    let hashed = latch_core::three::f32_numbers(got);
    let n = latch_value::object::get(&hashed, "length").into_owned();
    let h = latch_value::object::get(&hashed, "hash").into_owned();
    let mine = format!("{}:{}", latch_value::number::to_js_string(&n), latch_value::number::to_js_string(&h));
    Some(if rest == mine { Cmp::Exact } else { Cmp::Diff })
}

/// Compare an expected (TypeScript) value with a native one. Numbers must match bit for bit (any
/// NaN equals any NaN; -0 is not 0) unless `ulps` allows a distance.
pub fn compare(expected: &Value, got: &Value, ulps: u64) -> Cmp {
    match (expected, got) {
        (Value::Opaque(x), Value::F32(ys)) if x.starts_with("f32:") => hashed_f32(x, ys).unwrap_or(Cmp::Diff),
        (Value::Num(x), Value::Num(y)) => {
            if x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()) {
                Cmp::Exact
            } else {
                match ulp_distance(*x, *y) {
                    Some(d) if d <= ulps => Cmp::Ulps(d),
                    _ => Cmp::Diff,
                }
            }
        }
        (Value::Array(xs), Value::Array(ys)) => {
            if xs.len() != ys.len() {
                return Cmp::Diff;
            }
            merge(xs.iter().zip(ys.iter()).map(|(x, y)| compare(x, y, ulps)))
        }
        (Value::Object(xs), Value::Object(ys)) => {
            // Ordered: key order shows in JSON.stringify and in iteration.
            if xs.len() != ys.len() || xs.keys().zip(ys.keys()).any(|(a, b)| a != b) {
                return Cmp::Diff;
            }
            merge(xs.values().zip(ys.values()).map(|(x, y)| compare(x, y, ulps)))
        }
        // Float32Arrays bit for bit, as numbers are: any NaN equals any NaN, -0 is not 0.
        (Value::F32(xs), Value::F32(ys)) => {
            let same = |x: &f32, y: &f32| x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan());
            if xs.len() == ys.len() && xs.iter().zip(ys.iter()).all(|(x, y)| same(x, y)) {
                Cmp::Exact
            } else {
                Cmp::Diff
            }
        }
        // A recorded handle names its kind; a native one adds which (`handle:kind#id`). One the
        // fake names too (a BLE device, by its id) must be that one.
        (Value::Opaque(x), Value::Opaque(y)) if x.starts_with("handle:") => {
            if x == y || (!x.contains('#') && y.split('#').next() == Some(x.as_str())) { Cmp::Exact } else { Cmp::Diff }
        }
        (a, b) => {
            if a == b {
                Cmp::Exact
            } else {
                Cmp::Diff
            }
        }
    }
}

pub fn merge(results: impl Iterator<Item = Cmp>) -> Cmp {
    let mut out = Cmp::Exact;
    for r in results {
        out = match (out, r) {
            (Cmp::Diff, _) | (_, Cmp::Diff) => return Cmp::Diff,
            (Cmp::Ulps(a), Cmp::Ulps(b)) => Cmp::Ulps(a.max(b)),
            (Cmp::Ulps(a), Cmp::Exact) | (Cmp::Exact, Cmp::Ulps(a)) => Cmp::Ulps(a),
            (Cmp::Exact, Cmp::Exact) => Cmp::Exact,
        };
    }
    out
}

/// Relative tolerance for flows downstream of a node with an ulp allowance: a last-bit difference
/// in `sin` spreads through every node after it, so exact comparison stops meaning anything there.
pub const DRIFT: f64 = 1e-12;

/// Within a relative tolerance. NaN matches NaN, but a zero keeps its sign (`Object.is(-0, 0)` is
/// false, and `1 / x` tells them apart).
fn close(a: f64, b: f64, tolerance: f64) -> bool {
    if a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan()) {
        return true;
    }
    if a == 0.0 && b == 0.0 {
        return false;
    }
    a.is_finite() && b.is_finite() && (a - b).abs() <= tolerance * a.abs().max(b.abs()).max(1.0)
}

/// Split a string into number literals and the text between them.
fn tokens(s: &str) -> Vec<(bool, &str)> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let (mut i, mut last) = (0, 0);
    while i < b.len() {
        let start = i;
        let mut j = i;
        if b[j] == b'-' {
            j += 1;
        }
        let digits = j;
        while j < b.len() && (b[j].is_ascii_digit() || b[j] == b'.') {
            j += 1;
        }
        if j > digits && b[digits].is_ascii_digit() {
            if j < b.len() && (b[j] == b'e' || b[j] == b'E') {
                let mut k = j + 1;
                if k < b.len() && (b[k] == b'+' || b[k] == b'-') {
                    k += 1;
                }
                let exp = k;
                while k < b.len() && b[k].is_ascii_digit() {
                    k += 1;
                }
                if k > exp {
                    j = k;
                }
            }
            if start > last {
                out.push((false, &s[last..start]));
            }
            out.push((true, &s[start..j]));
            last = j;
            i = j;
        } else {
            i += 1;
        }
    }
    if last < s.len() {
        out.push((false, &s[last..]));
    }
    out
}

/// Compare within a relative tolerance (a node downstream of an ulp allowance, or with its own).
pub fn compare_within(expected: &Value, got: &Value, tolerance: f64) -> Cmp {
    let close = |a: f64, b: f64| close(a, b, tolerance);
    match (expected, got) {
        (Value::Opaque(x), Value::F32(ys)) if x.starts_with("f32:") => hashed_f32(x, ys).unwrap_or(Cmp::Diff),
        (Value::Num(x), Value::Num(y)) => {
            if x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()) {
                Cmp::Exact
            } else if close(*x, *y) {
                Cmp::Ulps(1)
            } else {
                Cmp::Diff
            }
        }
        (Value::Str(x), Value::Str(y)) => {
            if x == y {
                return Cmp::Exact;
            }
            let (tx, ty) = (tokens(x), tokens(y));
            let ok = tx.len() == ty.len()
                && tx.iter().zip(&ty).all(|((nx, a), (ny, b))| {
                    nx == ny
                        && match (*nx, a.parse::<f64>(), b.parse::<f64>()) {
                            // Two numbers in the text: within the tolerance. Text that only looks
                            // numeric (`192.168.0.1`) must match exactly.
                            (true, Ok(x), Ok(y)) => close(x, y),
                            _ => a == b,
                        }
                });
            if ok { Cmp::Ulps(1) } else { Cmp::Diff }
        }
        (Value::Array(xs), Value::Array(ys)) if xs.len() == ys.len() => {
            merge(xs.iter().zip(ys.iter()).map(|(x, y)| compare_within(x, y, tolerance)))
        }
        // Float32Arrays number by number, as an array of numbers is.
        (Value::F32(xs), Value::F32(ys)) if xs.len() == ys.len() => merge(xs.iter().zip(ys.iter()).map(|(x, y)| {
            if x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()) {
                Cmp::Exact
            } else if close(f64::from(*x), f64::from(*y)) {
                Cmp::Ulps(1)
            } else {
                Cmp::Diff
            }
        })),
        (Value::Object(xs), Value::Object(ys))
            if xs.len() == ys.len() && xs.keys().zip(ys.keys()).all(|(a, b)| a == b) =>
        {
            merge(xs.values().zip(ys.values()).map(|(x, y)| compare_within(x, y, tolerance)))
        }
        (a, b) => compare(a, b, 0),
    }
}

/// A frame's recorded `Math.random()` draws, handed out in order. Running past the end (the
/// native node drew more than the browser did) is noted and answered with 0.5.
#[derive(Default)]
pub struct RecordedDraws {
    draws: Vec<f64>,
    next: usize,
    overrun: bool,
}

impl RecordedDraws {
    pub fn new(frame_draws: &serde_json::Value) -> Self {
        let draws = frame_draws
            .as_array()
            .map_or_else(Vec::new, |a| a.iter().map(|d| d.as_f64().expect("a draw is a number")).collect());
        RecordedDraws { draws, next: 0, overrun: false }
    }

    /// `None` when every draw was used exactly once; otherwise what went wrong.
    pub fn mismatch(&self) -> Option<String> {
        if self.overrun {
            Some(format!("drew more than the {} recorded random numbers", self.draws.len()))
        } else if self.next < self.draws.len() {
            Some(format!("drew {} of the {} recorded random numbers", self.next, self.draws.len()))
        } else {
            None
        }
    }
}

impl latch_core::RandomSource for RecordedDraws {
    fn next_f64(&mut self) -> f64 {
        match self.draws.get(self.next) {
            Some(&d) => {
                self.next += 1;
                d
            }
            None => {
                self.overrun = true;
                0.5
            }
        }
    }
}

/// One clock's recorded readings, handed out in order.
struct Readings {
    what: &'static str,
    values: Vec<f64>,
    next: usize,
    overrun: bool,
}

impl Readings {
    fn new(what: &'static str, recorded: &serde_json::Value) -> Self {
        let values = recorded
            .as_array()
            .map_or_else(Vec::new, |a| a.iter().map(|d| d.as_f64().expect("a reading is a number")).collect());
        Readings { what, values, next: 0, overrun: false }
    }

    fn take(&mut self) -> f64 {
        match self.values.get(self.next) {
            Some(&v) => {
                self.next += 1;
                v
            }
            None => {
                self.overrun = true;
                0.0
            }
        }
    }

    /// The reading last handed out, else the next one, without taking it; NaN when there are none.
    fn current(&self) -> f64 {
        self.values.get(self.next.saturating_sub(1)).copied().unwrap_or(f64::NAN)
    }

    fn mismatch(&self) -> Option<String> {
        let (what, n) = (self.what, self.values.len());
        if self.overrun {
            Some(format!("read {what} more than the {n} recorded times"))
        } else if self.next < n {
            Some(format!("read {what} {} of the {n} recorded times", self.next))
        } else {
            None
        }
    }
}

/// A frame's recorded `Date.now()` and `performance.now()` readings, for a node that reads them,
/// and the zone its local time was in.
pub struct RecordedClock {
    date: Readings,
    perf: Readings,
    zone: latch_core::TimeZone,
    locale: String,
}

impl RecordedClock {
    /// The readings of `frame`, in UTC.
    pub fn new(frame: &serde_json::Value) -> Self {
        RecordedClock {
            date: Readings::new("Date.now()", &frame["dateNow"]),
            perf: Readings::new("performance.now()", &frame["perfNow"]),
            zone: latch_core::TimeZone::utc(),
            locale: "en-US".into(),
        }
    }

    /// In the default locale a vector file was recorded in ([`recorded_locale`]).
    pub fn in_locale(mut self, locale: &str) -> Self {
        locale.clone_into(&mut self.locale);
        self
    }

    /// In the zone a vector file was recorded in (its `timeZone`; UTC in files from before it).
    pub fn in_zone(mut self, zone: &latch_core::TimeZone) -> Self {
        self.zone = zone.clone();
        self
    }

    /// `None` when every reading was used exactly once; otherwise what went wrong.
    pub fn mismatch(&self) -> Option<String> {
        self.date.mismatch().or_else(|| self.perf.mismatch())
    }
}

impl latch_core::Clock for RecordedClock {
    fn date_now(&mut self) -> f64 {
        self.date.take()
    }
    /// V8's `new Date()` read its own clock, unrecorded: the frame's `Date.now()`, not counted.
    fn new_date(&mut self) -> f64 {
        self.date.current()
    }
    fn performance_now(&mut self) -> f64 {
        self.perf.take()
    }
    fn time_zone(&self) -> &latch_core::TimeZone {
        &self.zone
    }
    fn locale(&self) -> &str {
        &self.locale
    }
}

/// The default locale a vector file was recorded in: its `locale`, or `en-US` in files from
/// before it (every one was recorded in `en-US`).
pub fn recorded_locale(doc: &serde_json::Value) -> String {
    doc["locale"].as_str().unwrap_or("en-US").to_owned()
}

/// The zone a vector file was recorded in.
///
/// # Panics
/// When the system's time-zone database doesn't know the name.
pub fn recorded_zone(doc: &serde_json::Value) -> latch_core::TimeZone {
    match doc["timeZone"].as_str() {
        Some(name) => latch_core::TimeZone::named(name).unwrap_or_else(|| panic!("no time zone {name}")),
        None => latch_core::TimeZone::utc(),
    }
}

/// Whether `v` holds a three.js object (`three#<n>`).
pub fn holds_three(v: &Value) -> bool {
    match v {
        Value::Opaque(_) => latch_core::three::id_of(v).is_some(),
        Value::Array(xs) => xs.iter().any(holds_three),
        Value::Object(m) => m.values().any(holds_three),
        _ => false,
    }
}
