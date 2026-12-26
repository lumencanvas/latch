//! `@hackbuild/presence` 0.1.7's core, the version the app bundles: blinks, breathing, the gaze
//! (aversions, saccades, head recruitment) and the face that owns an avatar's moods and lid. Its
//! random numbers, samplers and springs are `@hackbuild/organic`'s, from his Rust crate (the
//! TypeScript is written to agree with it bit for bit).
//!
//! In the library's operation order throughout, with JavaScript's `Math` from libm.

use indexmap::{IndexMap, IndexSet};
use latch_value::math::{atan2, cos, exp, log, sin};
use latch_value::number::{js_hypot, js_max, js_min};
use organic::Rng;
use organic::sample::{ex_gaussian, gauss, log_normal, weighted_index};
use organic::spring::{Exp, SpringState, spring};
use std::f64::consts::PI;

pub use organic::Mulberry32;

/// `seededRng(seed)` for a string seed.
pub fn seeded_rng(seed: &str) -> Mulberry32 {
    Mulberry32::from_str_seed(seed)
}

/// Radians per degree.
const DEG: f64 = PI / 180.0;
const TAU: f64 = PI * 2.0;

/// `clamp(x, lo, hi)`: NaN through.
fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

fn clamp01(x: f64) -> f64 {
    clamp(x, 0.0, 1.0)
}

/// `Math.sign`: zero keeps its sign, NaN stays NaN.
pub fn js_sign(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        x
    }
}

/// `wrapAngle(a)`: into (-π, π].
fn wrap_angle(a: f64) -> f64 {
    let w = a - TAU * ((a + PI) / TAU).floor();
    if w == -PI { PI } else { w }
}

/// `yawPitch(from, to)`.
fn yaw_pitch(from: [f64; 3], to: [f64; 3]) -> (f64, f64) {
    let dx = to[0] - from[0];
    let dy = to[1] - from[1];
    let dz = to[2] - from[2];
    (atan2(dx, dz), atan2(dy, js_hypot(&[dx, dz])))
}

/// `direction(yaw, pitch)`.
fn direction(yaw: f64, pitch: f64) -> [f64; 3] {
    let c = cos(pitch);
    [sin(yaw) * c, sin(pitch), cos(yaw) * c]
}

/// `SeamHold`: a yaw behind the body keeps its side until it comes back round.
#[derive(Debug, Clone)]
struct SeamHold {
    limit: f64,
    value: f64,
}

impl SeamHold {
    fn update(&mut self, raw: f64) -> f64 {
        let mut r = wrap_angle(raw);
        let prev = self.value;
        if r.abs() > self.limit && prev.abs() > self.limit && js_sign(r) != js_sign(prev) {
            r += TAU * js_sign(prev);
        }
        self.value = r;
        r
    }
}

/// `Blink`: spontaneous blinks, 1 to 8 s apart, mostly single.
#[derive(Debug, Clone)]
pub struct Blink {
    pub weight: f64,
    pub count: u32,
    wait: f64,
    t: f64,
    pending_double: bool,
}

const MIN_GAP: f64 = 1.0;
const MAX_GAP: f64 = 8.0;
const SINGLE: f64 = 0.85;
const CLOSE: f64 = 0.06;
const OPEN: f64 = 0.12;

impl Blink {
    fn new(rng: &mut Mulberry32) -> Blink {
        let mut b = Blink { weight: 0.0, count: 0, wait: 0.0, t: -1.0, pending_double: false };
        b.wait = Blink::gap(rng);
        b
    }

    fn gap(rng: &mut Mulberry32) -> f64 {
        js_min(MAX_GAP, js_max(MIN_GAP, log_normal(3.0, 0.5, rng)))
    }

    fn trigger(&mut self) {
        if self.t >= 0.0 {
            return;
        }
        self.t = 0.0;
        self.count += 1;
    }

    fn update(&mut self, dt: f64, rng: &mut Mulberry32) -> f64 {
        if self.t < 0.0 {
            self.wait -= dt;
            if self.wait <= 0.0 {
                self.trigger();
                self.pending_double = rng.next_f64() > SINGLE;
                self.wait = Blink::gap(rng);
            }
        }
        if self.t >= 0.0 {
            self.t += dt;
            let t = self.t;
            self.weight = if t < CLOSE {
                t / CLOSE
            } else if t < CLOSE + OPEN {
                1.0 - (t - CLOSE) / OPEN
            } else {
                0.0
            };
            if t >= CLOSE + OPEN {
                self.t = -1.0;
                self.weight = 0.0;
                if self.pending_double {
                    self.pending_double = false;
                    self.wait = 0.08;
                }
            }
        }
        self.weight
    }
}

/// One breath's state (`Breath.update`'s result).
#[derive(Debug, Clone, Copy)]
pub struct BreathFrame {
    pub phase: f64,
    pub fill: f64,
    pub chest_pitch: f64,
    pub shoulder_rise: f64,
}

/// `Breath`: 14 breaths a minute, the rate drifting a little.
#[derive(Debug, Clone)]
pub struct Breath {
    rng: Mulberry32,
    rate: f64,
    depth: f64,
    phase: f64,
    drift: f64,
}

impl Breath {
    pub fn new(mut rng: Mulberry32) -> Breath {
        let phase = rng.next_f64();
        Breath { rng, rate: 14.0, depth: 1.0, phase, drift: 0.0 }
    }

    pub fn update(&mut self, dt: f64) -> BreathFrame {
        let e = exp(-dt / 8.0);
        self.drift = self.drift * e + 0.06 * (1.0 - e * e).sqrt() * gauss(&mut self.rng);
        let hz = (self.rate / 60.0) * (1.0 + js_max(-0.2, js_min(0.2, self.drift)));
        self.phase = (self.phase + hz * dt) % 1.0;
        let p = self.phase;
        let fill = if p < 0.4 { 0.5 - 0.5 * cos((PI * p) / 0.4) } else { 0.5 + 0.5 * cos((PI * (p - 0.4)) / 0.6) };
        BreathFrame { phase: p, fill, chest_pitch: 0.025 * self.depth * fill, shoulder_rise: 0.006 * self.depth * fill }
    }
}

/// How often the gaze looks away.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GazeMode {
    Talk,
    Listen,
    Think,
}

/// `AVERSION[mode]`: episode length and gap, each an ex-Gaussian's (mu, sigma, tau).
fn aversion(mode: GazeMode) -> ([f64; 3], [f64; 3]) {
    match mode {
        GazeMode::Talk => ([1.5, 0.3, 0.45], [2.3, 0.5, 0.5]),
        GazeMode::Listen => ([0.85, 0.2, 0.3], [5.3, 1.0, 1.0]),
        GazeMode::Think => ([2.6, 0.5, 0.9], [3.0, 0.6, 1.0]),
    }
}

const SACCADE_BINS: [(f64, f64); 8] = [
    (270.0, 0.204),
    (90.0, 0.177),
    (180.0, 0.168),
    (0.0, 0.155),
    (45.0, 0.074),
    (135.0, 0.074),
    (225.0, 0.074),
    (315.0, 0.074),
];
const THINK_BINS: [(f64, f64); 8] =
    [(90.0, 0.34), (270.0, 0.34), (0.0, 0.1), (180.0, 0.1), (45.0, 0.03), (135.0, 0.03), (225.0, 0.03), (315.0, 0.03)];

fn exg(p: [f64; 3], rng: &mut Mulberry32) -> f64 {
    ex_gaussian(p[0], p[1], p[2], rng)
}

/// A gaze frame (`GazeFrame`).
#[derive(Debug, Clone, Copy)]
pub struct GazeFrame {
    pub head_yaw: f64,
    pub head_pitch: f64,
    pub eye_yaw: f64,
    pub eye_pitch: f64,
    pub direction: [f64; 3],
    pub blink: f64,
    pub averted: bool,
    pub body_turn: f64,
    pub target_yaw: f64,
}

#[derive(Debug, Clone, Copy)]
struct Aversion {
    dy: f64,
    dp: f64,
    end: f64,
}

// The controller's options at their defaults (Alive passes none).
const EYE_ONLY_DEG: f64 = 16.0;
const HEAD_SLOPE: f64 = 0.77;
const HEAD_HALFLIFE: f64 = 0.12;
const EYE_YAW_DEG: f64 = 25.0;
const EYE_PITCH_DEG: f64 = 10.0;
const HEAD_YAW_LIMIT: f64 = 1.3;
const HEAD_PITCH_UP: f64 = 0.6;
const HEAD_PITCH_DOWN: f64 = 0.7;
const SEAM_LIMIT: f64 = 2.2;

/// `GazeController` with its default options (`organic` on).
#[derive(Debug, Clone)]
pub struct Gaze {
    blinker: Blink,
    rng: Mulberry32,
    target: Option<[f64; 3]>,
    mode: GazeMode,
    now: f64,
    aversion: Option<Aversion>,
    next_aversion: f64,
    micro: (f64, f64),
    next_micro: f64,
    seam: SeamHold,
    hy: SpringState,
    hp: SpringState,
    ey: SpringState,
    ep: SpringState,
    goal_y: f64,
    goal_p: f64,
    pend_y: f64,
    pend_p: f64,
    pend_at: f64,
    last_gy: f64,
    last_gp: f64,
}

fn rest() -> SpringState {
    SpringState { x: 0.0, v: 0.0, a: 0.0 }
}

impl Gaze {
    pub fn new(mut rng: Mulberry32) -> Gaze {
        let blinker = Blink::new(&mut rng);
        let next_aversion = exg(aversion(GazeMode::Listen).1, &mut rng);
        Gaze {
            blinker,
            rng,
            target: None,
            mode: GazeMode::Listen,
            now: 0.0,
            aversion: None,
            next_aversion,
            micro: (0.0, 0.0),
            next_micro: 0.0,
            seam: SeamHold { limit: SEAM_LIMIT, value: 0.0 },
            hy: rest(),
            hp: rest(),
            ey: rest(),
            ep: rest(),
            goal_y: 0.0,
            goal_p: 0.0,
            pend_y: 0.0,
            pend_p: 0.0,
            pend_at: 0.0,
            last_gy: 0.0,
            last_gp: 0.0,
        }
    }

    pub fn set_target(&mut self, p: [f64; 3]) {
        self.target = Some(p);
    }

    pub fn set_mode(&mut self, mode: GazeMode) {
        if mode == self.mode {
            return;
        }
        self.mode = mode;
        if mode == GazeMode::Think && self.aversion.is_none() {
            self.next_aversion = self.now;
        }
    }

    /// One step: `eye` the point between the eyes, `body_yaw` the body's facing.
    pub fn update(&mut self, dt: f64, eye: [f64; 3], body_yaw: f64) -> GazeFrame {
        self.now += dt;
        let (ty, tp) = match self.target {
            Some(t) => {
                let (y, p) = yaw_pitch(eye, t);
                (self.seam.update(y - body_yaw), p)
            }
            None => (self.seam.update(0.0), -0.2),
        };
        let mut off = (0.0, 0.0);
        let mut averted = false;
        if self.aversion.is_some_and(|a| self.now >= a.end) {
            self.aversion = None;
        }
        if self.aversion.is_none() && self.target.is_some() && self.now >= self.next_aversion {
            self.start_aversion();
        }
        if self.now >= self.next_micro {
            let talk = self.mode == GazeMode::Talk;
            self.next_micro = self.now
                + ex_gaussian(if talk { 0.42 } else { 0.7 }, 0.12, if talk { 0.35 } else { 0.8 }, &mut self.rng);
            let a = js_min(-6.9 * log(js_max(self.rng.next_f64(), 1e-3)), 9.0) * DEG * 0.5;
            let th = self.rng.next_f64() * PI * 2.0;
            self.micro = (cos(th) * a, sin(th) * a);
        }
        if let Some(av) = self.aversion {
            off = (av.dy + self.micro.0, av.dp + self.micro.1);
            averted = true;
        } else if self.target.is_some() {
            off = self.micro;
        }
        let reach = HEAD_YAW_LIMIT + EYE_YAW_DEG * DEG;
        let gy = clamp(ty + off.0, -reach, reach);
        let gp = clamp(tp + off.1, -HEAD_PITCH_DOWN - EYE_PITCH_DEG * DEG, HEAD_PITCH_UP + EYE_PITCH_DEG * DEG);
        let body_turn = if ty.abs() > HEAD_YAW_LIMIT { ty - js_sign(ty) * HEAD_YAW_LIMIT } else { 0.0 };
        if js_hypot(&[gy - self.last_gy, gp - self.last_gp]) > 0.3 && self.rng.next_f64() < 0.6 {
            self.blinker.trigger();
        }
        self.last_gy = gy;
        self.last_gp = gp;
        let half = EYE_ONLY_DEG * DEG;
        let mut hy = js_sign(gy) * js_max(0.0, HEAD_SLOPE * (gy.abs() - half));
        let mut hp = js_sign(gp) * js_max(0.0, HEAD_SLOPE * (gp.abs() - half * 0.6));
        hy = clamp(hy, gy - EYE_YAW_DEG * DEG, gy + EYE_YAW_DEG * DEG);
        hp = clamp(hp, gp - EYE_PITCH_DEG * DEG, gp + EYE_PITCH_DEG * DEG);
        hy = clamp(hy, -HEAD_YAW_LIMIT, HEAD_YAW_LIMIT);
        hp = clamp(hp, -HEAD_PITCH_DOWN, HEAD_PITCH_UP);
        if self.now >= self.pend_at {
            self.goal_y = self.pend_y;
            self.goal_p = self.pend_p;
        }
        if (hy - self.pend_y).abs() > 0.03 || (hp - self.pend_p).abs() > 0.03 {
            if self.now >= self.pend_at {
                self.pend_at = self.now + (0.02 + 0.03 * self.rng.next_f64());
            }
            self.pend_y = hy;
            self.pend_p = hp;
            if self.now >= self.pend_at {
                self.goal_y = hy;
                self.goal_p = hp;
            }
        }
        spring(&mut self.hy, self.goal_y, HEAD_HALFLIFE, dt, Exp::Exact);
        spring(&mut self.hp, self.goal_p, HEAD_HALFLIFE, dt, Exp::Exact);
        let ey_max = EYE_YAW_DEG * DEG;
        let ep_max = EYE_PITCH_DEG * DEG;
        spring(&mut self.ey, clamp(gy - self.hy.x, -ey_max, ey_max), 0.012, dt, Exp::Exact);
        spring(&mut self.ep, clamp(gp - self.hp.x, -ep_max, ep_max), 0.012, dt, Exp::Exact);
        let eye_yaw = clamp(self.ey.x, -ey_max, ey_max);
        let eye_pitch = clamp(self.ep.x, -ep_max, ep_max);
        let blink = self.blinker.update(dt, &mut self.rng);
        GazeFrame {
            head_yaw: self.hy.x,
            head_pitch: self.hp.x,
            eye_yaw,
            eye_pitch,
            direction: direction(body_yaw + self.hy.x + eye_yaw, self.hp.x + eye_pitch),
            blink,
            averted,
            body_turn,
            target_yaw: ty,
        }
    }

    fn start_aversion(&mut self) {
        let think = self.mode == GazeMode::Think;
        let (dur, gap) = aversion(self.mode);
        let dur = exg(dur, &mut self.rng);
        let bins = if think { &THINK_BINS } else { &SACCADE_BINS };
        let weights: Vec<f64> = bins.iter().map(|b| b.1).collect();
        let dir = bins[weighted_index(&weights, &mut self.rng)].0 * DEG;
        let a = (if think { 16.0 + 16.0 * self.rng.next_f64() } else { 9.0 + 17.0 * self.rng.next_f64() }) * DEG;
        self.aversion = Some(Aversion { dy: cos(dir) * a, dp: sin(dir) * a * 0.8, end: self.now + dur });
        self.next_aversion = self.now + dur + exg(gap, &mut self.rng);
    }
}

/// `RESTING_FACE`: the weights a quiet face rests at.
const RESTING: [(&str, f64); 2] = [("happy", 0.25), ("relaxed", 0.3)];

/// `Face`: eases moods toward their targets and writes every channel once a frame, through `sink`.
#[derive(Debug, Clone)]
pub struct Face {
    rate: f64,
    lid_name: String,
    mood: Option<(String, f64)>,
    target: IndexMap<String, f64>,
    current: IndexMap<String, f64>,
    mouth: IndexMap<String, f64>,
    written: IndexMap<String, f64>,
    clipped: IndexSet<String>,
    spoken: IndexSet<String>,
    lid_w: f64,
    blink_on: bool,
}

impl Default for Face {
    fn default() -> Face {
        let mut f = Face {
            rate: 8.0,
            lid_name: "blink".into(),
            mood: None,
            target: IndexMap::new(),
            current: IndexMap::new(),
            mouth: IndexMap::new(),
            written: IndexMap::new(),
            clipped: IndexSet::new(),
            spoken: IndexSet::new(),
            lid_w: 0.0,
            blink_on: true,
        };
        f.retarget();
        f
    }
}

impl Face {
    /// `set(name, weight)`: one mood held, or None for the resting face.
    pub fn set(&mut self, name: Option<&str>, weight: f64) {
        self.mood = name.map(|n| (n.to_owned(), clamp01(weight)));
        self.retarget();
    }

    /// `lid(weight)`.
    pub fn lid(&mut self, weight: f64) {
        self.lid_w = clamp01(weight);
    }

    /// `face.blink = on`.
    pub fn set_blink(&mut self, on: bool, sink: &mut dyn FnMut(&str, f64)) {
        self.blink_on = on;
        if !on {
            self.lid_w = 0.0;
            let lid = self.lid_name.clone();
            self.write(&lid, 0.0, sink);
        }
    }

    /// `face.mouth.setValue(name, w)`: a mouth shape for this frame.
    pub fn mouth(&mut self, name: &str, w: f64) {
        self.mouth.insert(name.to_owned(), clamp01(w));
    }

    /// `update(dt, clipFaces)`.
    pub fn update(&mut self, dt: f64, clip: Option<&IndexMap<String, f64>>, sink: &mut dyn FnMut(&str, f64)) {
        let k = 1.0 - exp(-self.rate * js_max(0.0, dt));
        for (name, &t) in &self.target {
            let c = self.current.get(name).copied().unwrap_or(0.0);
            self.current.insert(name.clone(), c + (t - c) * k);
        }
        let mut names: IndexSet<String> = self.current.keys().cloned().collect();
        names.extend(self.clipped.iter().cloned());
        names.extend(self.spoken.iter().cloned());
        names.extend(self.mouth.keys().cloned());
        if let Some(c) = clip {
            names.extend(c.keys().cloned());
        }
        names.shift_remove(&self.lid_name);
        let clip_of = |n: &str| clip.and_then(|c| c.get(n)).copied().unwrap_or(0.0);
        for name in &names {
            let speech = self.mouth.get(name).copied().unwrap_or(0.0);
            let v = if speech > 0.0 {
                speech
            } else {
                js_max(clip_of(name), self.current.get(name).copied().unwrap_or(0.0))
            };
            self.write(name, v, sink);
        }
        let lid = self.lid_name.clone();
        let w = if self.blink_on { js_max(self.lid_w, clip_of(&lid)) } else { 0.0 };
        self.write(&lid, w, sink);
        self.clipped = clip.map(|c| c.keys().cloned().collect()).unwrap_or_default();
        self.spoken = self.mouth.keys().cloned().collect();
        self.mouth.clear();
        let done: Vec<String> = self
            .target
            .iter()
            .filter(|(name, t)| **t == 0.0 && self.current.get(*name).copied().unwrap_or(0.0) < 1e-4)
            .map(|(name, _)| name.clone())
            .collect();
        for name in done {
            self.target.shift_remove(&name);
            self.current.shift_remove(&name);
        }
    }

    fn write(&mut self, name: &str, w: f64, sink: &mut dyn FnMut(&str, f64)) {
        let v = clamp01(w);
        self.written.insert(name.to_owned(), v);
        sink(name, v);
    }

    fn retarget(&mut self) {
        for t in self.target.values_mut() {
            *t = 0.0;
        }
        match &self.mood {
            Some((name, weight)) => {
                self.target.insert(name.clone(), *weight);
            }
            None => {
                for (name, w) in RESTING {
                    self.target.insert(name.to_owned(), clamp01(w));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn angles_wrap_into_a_half_open_turn() {
        assert_eq!(wrap_angle(-PI), PI);
        assert_eq!(wrap_angle(0.5), 0.5);
        assert!((wrap_angle(3.0 * PI / 2.0) + PI / 2.0).abs() < 1e-12);
    }

    #[test]
    fn a_seam_hold_keeps_its_side_behind() {
        let mut s = SeamHold { limit: 2.2, value: 0.0 };
        s.update(3.0);
        // Just past π the other way: held on the first side, past π.
        assert!(s.update(-3.0) > PI);
        // Back in front: let go.
        assert_eq!(s.update(0.5), 0.5);
    }

    #[test]
    fn a_blink_closes_then_opens() {
        let mut rng = seeded_rng("t");
        let mut b = Blink::new(&mut rng);
        b.wait = 0.0;
        assert_eq!(b.update(0.03, &mut rng), 0.5);
        assert_eq!(b.update(0.03, &mut rng), 1.0);
        b.update(0.2, &mut rng);
        assert_eq!(b.weight, 0.0);
    }
}
