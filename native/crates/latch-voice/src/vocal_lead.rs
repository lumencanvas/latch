//! engines/vocal-lead.ts with the parts of dsp/pitchglide.ts it reads: how early sung bends go out.

use crate::lyrics::sing::clamp;
use latch_value::math::{cos, exp, log, sin};
use std::f64::consts::PI;

/// `VOCAL_PLAN_LEAD`.
pub const VOCAL_PLAN_LEAD: f64 = 0.3;
const GLIDE: f64 = 0.17;
const OVERSHOOT: f64 = 0.095;
const PREPARATION: f64 = 0.25;
/// `CRITDAMP_SETTLE_98`.
const CRITDAMP_SETTLE_98: f64 = 5.83392170191739;
const MIN_DAMPING: f64 = 0.2;

/// `vocalDamping(overshoot)`.
pub fn vocal_damping(overshoot: f64) -> f64 {
    let os = if overshoot > 0.0 { if overshoot < 0.6 { overshoot } else { 0.6 } } else { 0.0 };
    if !(os > 1e-6) {
        return 1.0;
    }
    let l = log(os);
    -l / (PI * PI + l * l).sqrt()
}

/// `vocalGlideSpeed(glide)`.
pub fn vocal_glide_speed(glide: f64) -> f64 {
    let g = clamp(glide, 0.005, 0.5);
    CRITDAMP_SETTLE_98 / (2.0 * PI * g)
}

/// `vocalGlideLead(glide, overshoot, preparation)`: a `PitchGlide`'s `leadTime()`.
pub fn vocal_glide_lead(glide: Option<f64>, overshoot: Option<f64>, preparation: Option<f64>) -> f64 {
    let finite = |v: Option<f64>, d: f64| v.filter(|x| x.is_finite()).unwrap_or(d);
    let mut w = 2.0 * PI * 5.5;
    let mut zeta = 0.6;
    let speed = vocal_glide_speed(finite(glide, GLIDE));
    if speed.is_finite() {
        w = 2.0 * PI * clamp(speed, 0.1, 200.0);
    }
    let damping = vocal_damping(finite(overshoot, OVERSHOOT));
    if damping.is_finite() {
        zeta = clamp(damping, MIN_DAMPING, 1.0);
    }
    let prep = clamp(clamp(finite(preparation, PREPARATION), 0.0, 1.0), 0.0, 1.0);
    let step_response = |t: f64| {
        let e0 = -1.0;
        let v0 = -w * prep;
        let k = exp(-zeta * w * t);
        if zeta >= 1.0 - 1e-9 {
            return 1.0 + k * (e0 + (v0 + w * e0) * t);
        }
        let wd = w * (1.0 - zeta * zeta).sqrt();
        1.0 + k * (e0 * cos(wd * t) + ((v0 + zeta * w * e0) / wd) * sin(wd * t))
    };
    let mut lo = 0.0;
    let mut hi = 10.0 / w;
    for _ in 0..60 {
        let t = 0.5 * (lo + hi);
        if step_response(t) < 0.5 {
            lo = t;
        } else {
            hi = t;
        }
    }
    0.5 * (lo + hi)
}
