//! `histogram`: src/renderer/registry/math/histogram/node.ts (+ logic.ts)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_number};

const MAX_BINS: f64 = 1024.0;

/// Bins for the range: Count even slices, or one per whole number from Min to Max.
fn bin_count(mode: &str, min: f64, max: f64, bins: f64) -> f64 {
    if mode == "whole" {
        return js_min(MAX_BINS, js_max(min, max).floor() - js_min(min, max).ceil() + 1.0);
    }
    js_max(1.0, js_min(MAX_BINS, js_round(bins)))
}

/// Which bin a value falls in; past either end counts in the end bins. -1 for non-numbers.
fn bin_of(value: f64, mode: &str, min: f64, max: f64, n: f64) -> f64 {
    if !value.is_finite() {
        return -1.0;
    }
    let lo = js_min(min, max);
    let hi = js_max(min, max);
    let i = if mode == "whole" {
        js_round(value) - lo.ceil()
    } else if hi > lo {
        (((value - lo) / (hi - lo)) * n).floor()
    } else {
        0.0
    };
    js_min(n - 1.0, js_max(0.0, i))
}

/// The value a bin stands for: its whole number, or the middle of its slice.
fn bin_value(i: f64, mode: &str, min: f64, max: f64, n: f64) -> f64 {
    let lo = js_min(min, max);
    let hi = js_max(min, max);
    if mode == "whole" {
        return lo.ceil() + i;
    }
    lo + ((i + 0.5) * (hi - lo)) / n
}

struct State {
    counts: Vec<f64>,
    /// Bin of each sample still in the window, oldest first (a ring buffer).
    recent: Vec<usize>,
    head: usize,
    layout: String,
}

#[derive(Default)]
pub struct Histogram(Option<State>);

impl Node for Histogram {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mode = ctx.str("mode", "even");
        let min = ctx.num("min", 0.0);
        let max = ctx.num("max", 1.0);
        let n = bin_count(&mode, min, max, ctx.num("bins", 10.0));
        let window = js_max(0.0, js_min(100_000.0, js_round(ctx.num("window", 0.0))));
        let layout = format!(
            "{mode}|{}|{}|{}|{}",
            number_to_string(min),
            number_to_string(max),
            number_to_string(n),
            number_to_string(window)
        );
        // `!s || s.layout !== layout || ctx.trig('reset')`: the reset edge is only read when the
        // first two are false.
        let stale = self.0.as_ref().is_none_or(|s| s.layout != layout);
        if stale || ctx.trig("reset") {
            self.0 = Some(State { counts: vec![0.0; n as usize], recent: Vec::new(), head: 0, layout });
        }
        let sample_now = if ctx.str("sample", "every-frame") == "on-trigger" { ctx.trig("trigger") } else { true };
        let raw = ctx.input("value");
        let s = self.0.as_mut().expect("set above");
        if sample_now && !raw.is_nullish() {
            let bin = bin_of(to_number(raw), &mode, min, max, n);
            if bin >= 0.0 {
                let bin = bin as usize;
                s.counts[bin] += 1.0;
                let window = window as usize;
                if window > 0 {
                    if s.recent.len() < window {
                        s.recent.push(bin);
                    } else {
                        // The oldest value leaves the window.
                        s.counts[s.recent[s.head]] -= 1.0;
                        s.recent[s.head] = bin;
                        s.head = (s.head + 1) % window;
                    }
                }
            }
        }
        let mut best = 0;
        let mut total = 0.0;
        for i in 0..s.counts.len() {
            total += s.counts[i];
            if s.counts[i] > s.counts[best] {
                best = i;
            }
        }
        Ok(outputs([
            ("counts", Value::array(s.counts.iter().map(|c| Value::Num(*c)).collect())),
            ("mostCommon", Value::Num(if total > 0.0 { bin_value(best as f64, &mode, min, max, n) } else { 0.0 })),
            ("total", Value::Num(total)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Histogram>("histogram")];
