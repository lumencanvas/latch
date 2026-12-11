//! `timeline`: src/renderer/registry/timing/timeline/node.ts

use crate::curve;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_min};

const MAX_TRACKS: usize = 4;

/// Each track's curve when its control is unset.
fn default_curve(track: usize) -> Value {
    let pts: &[(f64, f64)] = match track {
        1 => &[(0.0, 0.0), (1.0, 1.0)],
        2 => &[(0.0, 0.0), (0.5, 1.0), (1.0, 0.0)],
        3 => &[(0.0, 1.0), (1.0, 0.0)],
        _ => &[(0.0, 0.0), (0.25, 1.0), (0.75, 1.0), (1.0, 0.0)],
    };
    Value::array(pts.iter().map(|&(x, y)| Value::array(vec![Value::Num(x), Value::Num(y)])).collect())
}

#[derive(Default)]
pub struct Timeline {
    t: f64,
    playing: bool,
    started: bool,
}

impl Node for Timeline {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `ctx.num(...) || 8`: a zero length is the default.
        let length = ctx.num("duration", 8.0);
        let duration = js_min(3600.0, js_max(0.1, if length == 0.0 { 8.0 } else { length }));
        let looping = ctx.bool("loop", true);
        if !self.started {
            self.started = true;
            self.playing = ctx.bool("autoPlay", true);
        }
        let speed = ctx.num("speed", 1.0);
        let back = speed < 0.0; // played backwards, the start is the end
        self.t = js_min(self.t, duration);
        if ctx.trig("restart") {
            self.t = if back { duration } else { 0.0 };
            self.playing = true;
        }
        if ctx.trig("play") {
            if !looping && (if back { self.t <= 0.0 } else { self.t >= duration }) {
                self.t = if back { duration } else { 0.0 };
            }
            self.playing = true;
        }
        if ctx.trig("stop") {
            self.playing = false;
        }
        let mut ended = false;
        match ctx.input("time") {
            Value::Num(scrub) if scrub.is_finite() => self.t = js_min(duration, js_max(0.0, *scrub)),
            _ if self.playing => {
                let mut t = self.t + js_max(0.0, ctx.delta_time) * speed;
                if t >= duration || t < 0.0 {
                    ended = true;
                    if looping {
                        t = ((t % duration) + duration) % duration;
                    } else {
                        t = if t < 0.0 { 0.0 } else { duration };
                        self.playing = false;
                    }
                }
                self.t = t;
            }
            _ => {}
        }
        let progress = self.t / duration;
        let mut out = Outputs::new();
        out.insert("time".into(), Value::Num(self.t));
        out.insert("progress".into(), Value::Num(progress));
        out.insert("playing".into(), Value::Bool(self.playing));
        out.insert("end".into(), Value::Num(if ended { 1.0 } else { 0.0 }));
        for i in 1..=MAX_TRACKS {
            let raw = match ctx.control(&format!("curve{i}")) {
                v if v.is_nullish() => default_curve(i),
                v => v.clone(),
            };
            let v = curve::evaluate(&curve::normalize(&raw), progress);
            let lo = ctx.num(&format!("min{i}"), 0.0);
            let hi = ctx.num(&format!("max{i}"), 1.0);
            out.insert(format!("track{i}"), Value::Num(lo + (hi - lo) * v));
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Timeline>("timeline")];
