//! `random`: src/renderer/registry/math/random/node.ts and logic.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::{Parity, Ported};
use latch_value::Value;
use latch_value::math::sin;
use latch_value::number::{js_max, js_min, js_round, parse_float, to_int32, to_js_string};
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

/// The most values Shuffle deals; a bigger range would be a huge deck.
const SHUFFLE_MAX: f64 = 4096.0;

/// `seededUnit`: a deterministic hash of a seed into [0, 1).
fn seeded_unit(seed: f64) -> f64 {
    let x = sin(seed * 12.9898) * 43758.5453;
    x - x.floor()
}

/// `seededStream`: mulberry32, in JavaScript's int32/uint32 arithmetic.
#[derive(Clone)]
struct Mulberry32(u32);

impl Mulberry32 {
    fn new(seed: f64) -> Self {
        // `(Math.floor(seed * 1000) ^ 0x9e3779b9) >>> 0`
        Mulberry32((to_int32((seed * 1000.0).floor()) as u32) ^ 0x9e37_79b9)
    }

    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}

/// `intRange`: whole numbers from min to max inclusive.
fn int_range(min: f64, max: f64) -> (f64, f64) {
    let lo = js_min(min, max).ceil();
    let hi = js_max(min, max).floor();
    (lo, js_max(lo, hi))
}

/// `walkStep`: move by up to `step` either way, reflecting off the ends.
fn walk_step(value: f64, step: f64, lo: f64, hi: f64, u: f64, integer: bool) -> f64 {
    if hi <= lo {
        return lo;
    }
    let mut delta = (u * 2.0 - 1.0) * step.abs();
    if integer {
        delta = js_round(delta);
    }
    let next = value + delta;
    let span = hi - lo;
    let mut off = (next - lo) % (2.0 * span);
    if off < 0.0 {
        off += 2.0 * span;
    }
    let next = lo + if off > span { 2.0 * span - off } else { off };
    if integer { js_round(next) } else { next }
}

/// `dealShuffle`. The deck holds indexes; `None` is JavaScript's `undefined`, which is what a
/// NaN-sized deck deals (`n <= 1` is false for NaN, nothing is pushed, `pop()` finds nothing).
fn deal_shuffle(deck: &mut Vec<f64>, n: f64, last: Option<f64>, rnd: &mut dyn FnMut() -> f64) -> Option<f64> {
    if n <= 1.0 {
        return Some(0.0);
    }
    if deck.is_empty() {
        let mut i = 0.0;
        while i < n {
            deck.push(i);
            i += 1.0;
        }
        let mut i = n - 1.0;
        while i > 0.0 {
            let j = (rnd() * (i + 1.0)).floor() as usize;
            deck.swap(i as usize, j);
            i -= 1.0;
        }
        // Keep the last-dealt index from coming straight back.
        if let (Some(&top), Some(last)) = (deck.last(), last)
            && top == last
        {
            let end = deck.len() - 1;
            deck.swap(0, end);
        }
    }
    deck.pop()
}

static WEIGHT_SEPARATORS: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"[\s,;]+", "").expect("valid"));

/// `parseWeights`: an array, or a "1, 2, 1" string; negatives and junk count as 0.
fn parse_weights(v: &Value) -> Vec<f64> {
    let raw: Vec<Value> = match v {
        Value::Array(a) => a.to_vec(),
        Value::Str(s) => {
            WEIGHT_SEPARATORS.split(s, None).into_iter().flatten().filter(|p| !p.is_empty()).map(Value::Str).collect()
        }
        _ => Vec::new(),
    };
    raw.iter()
        .map(|x| {
            let n = match x {
                Value::Num(n) => *n,
                other => parse_float(&to_js_string(other)),
            };
            if n.is_finite() && n > 0.0 { n } else { 0.0 }
        })
        .collect()
}

/// `pickWeighted`: an index with probability proportional to its weight; -1 when none has any.
fn pick_weighted(weights: &[f64], u: f64) -> f64 {
    let total = weights.iter().fold(0.0, |a, b| a + b);
    if total <= 0.0 {
        return -1.0;
    }
    let mut target = u * total;
    for (i, &w) in weights.iter().enumerate() {
        target -= w;
        if target < 0.0 && w > 0.0 {
            return i as f64;
        }
    }
    weights.iter().rposition(|&w| w > 0.0).map_or(-1.0, |i| i as f64)
}

/// `RandomState`: one object shared by every kind, as in the TypeScript.
#[derive(Default)]
pub struct Random {
    created: bool,
    held: Option<f64>,
    walk: Option<f64>,
    deck: Vec<f64>,
    deck_for: String,
    last: Option<f64>,
    result: Option<f64>,
    index: Option<f64>,
    seed: Option<f64>,
    rnd: Option<Mulberry32>,
}

impl Random {
    /// `randomState.getOrCreate(...)`: `{ deck: [], deckFor: '', last: -1, index: 0 }`.
    fn state(&mut self) -> &mut Self {
        if !self.created {
            *self = Random { created: true, last: Some(-1.0), index: Some(0.0), ..Random::default() };
        }
        self
    }
}

fn num_or_undef(v: Option<f64>) -> Value {
    v.map_or(Value::Undefined, Value::Num)
}

impl Node for Random {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let min = ctx.num("min", 0.0);
        let max = ctx.num("max", 1.0);
        let kind = ctx.str("kind", "uniform");
        let on_trigger = ctx.control_or("mode", Value::from("every-frame")).is_str("on-trigger");
        let integer = ctx.control_or("integer", Value::Bool(false)).truthy();
        let seeded = *ctx.input("seed") != Value::Undefined;

        if !matches!(kind.as_str(), "walk" | "shuffle" | "weighted") {
            let (lo, hi) = int_range(min, max);
            let scale = |u: f64| {
                if integer { lo + js_min(hi - lo, (u * (hi - lo + 1.0)).floor()) } else { u * (max - min) + min }
            };
            let out = |v: f64| {
                outputs([("result", Value::Num(v)), ("index", Value::Num(if integer { v - lo } else { 0.0 }))])
            };
            // A connected seed gives a fixed value per seed.
            if seeded {
                return Ok(out(scale(seeded_unit(ctx.num("seed", 0.0)))));
            }
            if on_trigger {
                // Draw once, then hold until the Trigger input's rising edge.
                let s = self.state();
                if s.held.is_none() || ctx.trig("trigger") {
                    s.held = Some(ctx.random());
                }
                return Ok(out(scale(s.held.expect("set above"))));
            }
            return Ok(out(scale(ctx.random())));
        }

        let s = self.state();
        // A wired seed: a repeatable sequence, restarted when the seed changes.
        if seeded {
            let seed = ctx.num("seed", 0.0);
            // `s.seed !== seed || !s.rnd` (NaN never equals itself, so a NaN seed restarts each frame)
            if s.seed.is_none_or(|old| old != seed) || s.rnd.is_none() {
                s.seed = Some(seed);
                s.rnd = Some(Mulberry32::new(seed));
                s.deck.clear();
                s.last = Some(-1.0);
                s.walk = None;
                s.result = None;
            }
        } else if s.rnd.is_some() {
            s.rnd = None;
            s.seed = None;
        }
        let mut stream = s.rnd.take();
        let mut rnd = |ctx: &mut Ctx<'_>| match stream.as_mut() {
            Some(m) => m.next(),
            None => ctx.random(),
        };

        let draw = s.result.is_none() || !on_trigger || ctx.trig("trigger");
        if draw {
            if kind == "walk" {
                let (lo, hi) = if integer { int_range(min, max) } else { (js_min(min, max), js_max(min, max)) };
                // Starts in the middle, then wanders.
                let from = s.walk.unwrap_or(if integer { js_round((lo + hi) / 2.0) } else { (lo + hi) / 2.0 });
                let walked = if s.result.is_none() {
                    from
                } else {
                    walk_step(from, ctx.num("step", 0.1), lo, hi, rnd(ctx), integer)
                };
                s.walk = Some(walked);
                s.result = Some(walked);
                s.index = Some(if integer { walked - lo } else { 0.0 });
            } else if kind == "shuffle" {
                let (lo, hi_raw) = int_range(min, max);
                let hi = js_min(hi_raw, lo + SHUFFLE_MAX - 1.0);
                let key = format!("{}:{}", to_js_string(&Value::Num(lo)), to_js_string(&Value::Num(hi)));
                if s.deck_for != key {
                    s.deck.clear();
                    s.deck_for = key;
                    s.last = Some(-1.0);
                }
                let i = deal_shuffle(&mut s.deck, hi - lo + 1.0, s.last, &mut || rnd(ctx));
                s.last = i;
                s.index = i;
                // `lo + undefined` is NaN.
                s.result = Some(i.map_or(f64::NAN, |i| lo + i));
            } else {
                let wired = ctx.input("weights");
                let source = if wired.is_nullish() { ctx.control("weights") } else { wired };
                let weights = parse_weights(source);
                let i = pick_weighted(&weights, rnd(ctx));
                // No usable weights: Min, with index -1.
                s.index = Some(i);
                s.result = Some(min.ceil() + js_max(0.0, i));
            }
        }
        s.rnd = stream;
        Ok(outputs([("result", num_or_undef(s.result)), ("index", num_or_undef(s.index))]))
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<Random>("random")
        // A wired seed hashes as `fract(sin(seed × 12.9898) × 43758.5453)`. V8's `sin` changes in
        // the last bit between versions (Node 22 and 24 disagree), and the hash multiplies that
        // bit by about 2^15, about 2e-11 in the draw. Scaled by Max − Min, 1e-9 covers it and is
        // still far below any real mistake.
        .parity(Parity::Relative(1e-9)),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mulberry32_matches_javascript() {
        // `seededStream(seed)`'s first three draws in Node. NaN and 4294967.296 (ToInt32 wraps
        // 4294967296 to 0) seed as 0 does.
        let cases: [(f64, [f64; 3]); 5] = [
            (1.0, [0.47329374006949365, 0.7490504025481641, 0.9387661218643188]),
            (-2.5, [0.26330983522348106, 0.5383781509008259, 0.6597041306085885]),
            (0.0, [0.3588899802416563, 0.10590326134115458, 0.675290479324758]),
            (1e12, [0.692293633474037, 0.717774701770395, 0.04987538908608258]),
            (f64::NAN, [0.3588899802416563, 0.10590326134115458, 0.675290479324758]),
        ];
        for (seed, expected) in cases {
            let mut m = Mulberry32::new(seed);
            let got = [m.next(), m.next(), m.next()];
            assert_eq!(got.map(f64::to_bits), expected.map(f64::to_bits), "seed {seed}");
        }
        let mut m = Mulberry32::new(4294967.296);
        assert_eq!(m.next().to_bits(), 0.3588899802416563f64.to_bits());
    }
}
