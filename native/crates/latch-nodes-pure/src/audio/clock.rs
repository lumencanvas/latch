//! bellows' clock, for the one LATCH node that plays on it (the Bellows Workstation): the
//! transport (bellowsjs `seq/transport.ts`) with its tempo map (`seq/tempomap.ts`), and the
//! lookahead scheduler (`core/scheduler.ts`) its 25 ms timer drives. Pure logic on times the
//! caller gives, as bellows' own is. LATCH only sets tempos (no ramps), swing, start and stop, so
//! the tempo map here holds step changes; every formula is bellows' own, in its order.

use latch_value::number::to_int32;

/// `TempoMap` with step points only (`setBpm`).
#[derive(Clone, Debug)]
pub struct TempoMap {
    /// Beat, bpm; sorted by beat.
    points: Vec<(f64, f64)>,
    cum: Vec<f64>,
    zero_time: f64,
    dirty: bool,
}

impl TempoMap {
    pub fn new(bpm: f64) -> TempoMap {
        let mut t = TempoMap { points: Vec::new(), cum: Vec::new(), zero_time: 0.0, dirty: true };
        t.set_bpm(0.0, bpm);
        t
    }

    /// `setBpm(beat, bpm)`: a step to `bpm` at `beat`, replacing one already there.
    pub fn set_bpm(&mut self, beat: f64, bpm: f64) {
        let pts = &mut self.points;
        let mut i = 0;
        while i < pts.len() && pts[i].0 < beat {
            i += 1;
        }
        if i < pts.len() && pts[i].0 == beat {
            pts[i] = (beat, bpm);
        } else {
            pts.insert(i, (beat, bpm));
        }
        self.dirty = true;
    }

    pub fn beat_to_seconds(&mut self, beat: f64) -> f64 {
        self.rebuild();
        self.raw_time(beat) - self.zero_time
    }

    pub fn seconds_to_beat(&mut self, sec: f64) -> f64 {
        self.rebuild();
        let raw = sec + self.zero_time;
        let pts = &self.points;
        let cum = &self.cum;
        let last = pts.len() - 1;
        if raw <= cum[0] {
            return pts[0].0 + ((raw - cum[0]) * pts[0].1) / 60.0;
        }
        if raw >= cum[last] {
            return pts[last].0 + ((raw - cum[last]) * pts[last].1) / 60.0;
        }
        let (mut lo, mut hi) = (0, last);
        while lo < hi {
            let mid = (lo + hi + 1) >> 1;
            if cum[mid] <= raw {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        // A step segment: its slope is 0, so bellows takes the linear branch.
        let p0 = pts[lo];
        let dt = raw - cum[lo];
        p0.0 + (dt * p0.1) / 60.0
    }

    fn point_index_for(&self, beat: f64) -> isize {
        let pts = &self.points;
        if beat < pts[0].0 {
            return -1;
        }
        let (mut lo, mut hi) = (0, pts.len() - 1);
        while lo < hi {
            let mid = (lo + hi + 1) >> 1;
            if pts[mid].0 <= beat {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        lo as isize
    }

    /// `segSeconds(t0, k, db)` for a step segment (`k` 0).
    fn seg_seconds(t0: f64, db: f64) -> f64 {
        (60.0 * db) / t0
    }

    fn raw_time(&self, beat: f64) -> f64 {
        let pts = &self.points;
        let cum = &self.cum;
        let i = self.point_index_for(beat);
        if i < 0 {
            return cum[0] + (60.0 * (beat - pts[0].0)) / pts[0].1;
        }
        let i = i as usize;
        if i >= pts.len() - 1 {
            let p = pts[pts.len() - 1];
            return cum[pts.len() - 1] + (60.0 * (beat - p.0)) / p.1;
        }
        let p0 = pts[i];
        cum[i] + Self::seg_seconds(p0.1, beat - p0.0)
    }

    fn rebuild(&mut self) {
        if !self.dirty {
            return;
        }
        let pts = &self.points;
        let mut cum = vec![0.0; pts.len()];
        for i in 0..pts.len() - 1 {
            let (p0, p1) = (pts[i], pts[i + 1]);
            cum[i + 1] = cum[i] + Self::seg_seconds(p0.1, p1.0 - p0.0);
        }
        self.cum = cum;
        self.dirty = false;
        self.zero_time = 0.0;
        self.zero_time = self.raw_time(0.0);
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Stopped,
    Running,
}

/// `Transport`: musical position against the context's clock.
#[derive(Clone, Debug)]
pub struct Transport {
    pub tempo: TempoMap,
    pub state: State,
    origin_seconds: f64,
    origin_beat: f64,
    swing_amount: f64,
    swing_subdivision: f64,
}

impl Default for Transport {
    fn default() -> Self {
        Transport {
            tempo: TempoMap::new(120.0),
            state: State::Stopped,
            origin_seconds: 0.0,
            origin_beat: 0.0,
            swing_amount: 0.0,
            swing_subdivision: 0.5,
        }
    }
}

impl Transport {
    /// `start(atSeconds)`: beat 0 at that time.
    pub fn start(&mut self, at: f64) {
        self.origin_seconds = at;
        self.origin_beat = 0.0;
        self.state = State::Running;
    }

    pub fn stop(&mut self) {
        self.state = State::Stopped;
    }

    /// `setBpm(bpm, atSeconds)`: while running the origin re-anchors at `at` and the step lands at
    /// the beat there; otherwise the change applies from beat 0.
    pub fn set_bpm(&mut self, bpm: f64, at: f64) {
        if self.state == State::Running {
            let beat = self.beat_at(at);
            self.origin_beat = beat;
            self.origin_seconds = at;
            self.tempo.set_bpm(beat, bpm);
        } else {
            self.tempo.set_bpm(0.0, bpm);
        }
    }

    /// `beatAt(seconds)`: 0 while stopped.
    pub fn beat_at(&mut self, seconds: f64) -> f64 {
        if self.state == State::Stopped {
            return 0.0;
        }
        let origin_time = self.tempo.beat_to_seconds(self.origin_beat);
        self.tempo.seconds_to_beat(origin_time + (seconds - self.origin_seconds))
    }

    /// `secondsAt(beat)`.
    pub fn seconds_at(&mut self, beat: f64) -> f64 {
        let origin_time = self.tempo.beat_to_seconds(self.origin_beat);
        self.origin_seconds + self.tempo.beat_to_seconds(beat) - origin_time
    }

    /// `setSwing(amount, subdivision)`.
    pub fn set_swing(&mut self, amount: f64, subdivision: f64) {
        self.swing_amount = amount;
        self.swing_subdivision = subdivision;
    }

    fn swung_beat(&self, beat: f64) -> f64 {
        if self.swing_amount == 0.0 {
            return beat;
        }
        let n = (beat / self.swing_subdivision + 1e-9).floor();
        if to_int32(n) & 1 == 0 {
            return beat;
        }
        beat + self.swing_amount * self.swing_subdivision * 0.5
    }

    /// `scheduleHorizon(fromSec, toSec, subdivision)`: every tick whose swung time falls in
    /// [from, to), as (seconds, step). Nothing unless running.
    pub fn schedule_horizon(&mut self, from: f64, to: f64, subdivision: f64) -> Vec<(f64, f64)> {
        let mut out = Vec::new();
        if self.state != State::Running {
            return out;
        }
        let start_beat = self.beat_at(from);
        let mut n = ((start_beat / subdivision - 1e-9).floor() - 1.0).max(0.0);
        loop {
            let beat = self.swung_beat(n * subdivision);
            let seconds = self.seconds_at(beat);
            if seconds >= to {
                return out;
            }
            if seconds >= from {
                out.push((seconds, n));
            }
            n += 1.0;
        }
    }

    /// `durationSeconds(beats, at)` for a note length in beats: stopped transports still honour
    /// the tempo map.
    pub fn duration_seconds(&mut self, beats: f64, at: f64) -> f64 {
        if self.state != State::Running {
            return self.tempo.beat_to_seconds(beats);
        }
        let start = self.beat_at(at);
        self.seconds_at(start + beats) - at
    }
}

/// `CATCHUP`: how far behind now a window may reach.
const CATCHUP: f64 = 0.25;

/// A subscription (`clock.at(subdivision, cb)`): `owner` is the node whose callback it is.
#[derive(Clone, Debug)]
struct Sub {
    id: u64,
    owner: String,
    subdivision: f64,
    scheduled_to: f64,
    last_step: f64,
}

/// `Scheduler`: the lookahead windows, adaptive to the timer's cadence.
#[derive(Clone, Debug)]
pub struct Scheduler {
    subs: Vec<Sub>,
    horizon: f64,
    last_tick: f64,
    gap: f64,
    next_id: u64,
}

impl Default for Scheduler {
    fn default() -> Self {
        Scheduler { subs: Vec::new(), horizon: 0.12, last_tick: -1.0, gap: 0.0, next_id: 0 }
    }
}

impl Scheduler {
    /// `at(subdivision, cb)`: the subscription's id, for [`Scheduler::off`].
    pub fn at(&mut self, subdivision: f64, owner: &str) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        self.subs.push(Sub {
            id,
            owner: owner.to_owned(),
            subdivision,
            scheduled_to: f64::NEG_INFINITY,
            last_step: -1.0,
        });
        id
    }

    pub fn off(&mut self, id: u64) {
        self.subs.retain(|s| s.id != id);
    }

    pub fn is_empty(&self) -> bool {
        self.subs.is_empty()
    }

    /// `rewind()`: window tracking reset, for a transport restart.
    pub fn rewind(&mut self) {
        self.last_tick = -1.0;
        self.gap = 0.0;
        for s in &mut self.subs {
            s.scheduled_to = f64::NEG_INFINITY;
            s.last_step = -1.0;
        }
    }

    /// `tick(nowSeconds)`: the callbacks to make, in order, as (owner, tick seconds).
    pub fn tick(&mut self, transport: &mut Transport, now: f64) -> Vec<(String, f64)> {
        if self.last_tick >= 0.0 {
            let observed = now - self.last_tick;
            self.gap = (self.gap * 0.9).max(observed);
        }
        self.last_tick = now;
        let to = now + self.horizon.max(self.gap * 1.5);
        let back = CATCHUP.max(self.gap);
        let mut calls = Vec::new();
        for s in &mut self.subs {
            let from = if s.scheduled_to == f64::NEG_INFINITY { now } else { s.scheduled_to.max(now - back) };
            if to <= from {
                continue;
            }
            for (seconds, step) in transport.schedule_horizon(from, to, s.subdivision) {
                if step <= s.last_step {
                    continue;
                }
                s.last_step = step;
                calls.push((s.owner.clone(), seconds));
            }
            s.scheduled_to = to;
        }
        calls
    }
}
