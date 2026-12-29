//! MIDI clock: services/midi/clock.ts. 24 ticks per quarter note, plus Start / Continue / Stop;
//! sent scheduled a little ahead, followed by measuring the ticks' spacing.

use super::Message;
use latch_value::number::js_round;

pub const PPQN: f64 = 24.0;
/// How far ahead ticks are scheduled.
pub const LOOKAHEAD_MS: f64 = 150.0;
/// A frame later than this restarts the tick grid instead of sending a burst.
const LATE_MS: f64 = 60.0;

/// JavaScript's `Math.max` and `Math.min` of two: NaN wins.
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }
}
pub fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) }
}

/// A message to send, now or at a `performance.now()` time.
pub type Timed = (Vec<u8>, Option<f64>);

#[derive(Debug, Clone)]
pub struct ClockSender {
    pub bpm: f64,
    pub running: bool,
    pub ticks: f64,
    next_at: f64,
    queued_until: f64,
    start_at: f64,
    beats: std::collections::VecDeque<f64>,
}

impl Default for ClockSender {
    fn default() -> Self {
        ClockSender {
            bpm: 120.0,
            running: false,
            ticks: 0.0,
            next_at: 0.0,
            queued_until: 0.0,
            start_at: 0.0,
            beats: Default::default(),
        }
    }
}

impl ClockSender {
    fn tick_ms(&self) -> f64 {
        60_000.0 / (js_max(1.0, self.bpm) * PPQN)
    }

    /// Start at `now`; after ticks still queued in the port unless it `cleared` them.
    pub fn start(&mut self, now: f64, cleared: bool) -> Vec<Timed> {
        let at = if cleared { now } else { js_max(now, self.queued_until) };
        self.running = true;
        self.ticks = 0.0;
        self.beats.clear();
        self.next_at = at;
        self.queued_until = 0.0;
        self.start_at = at;
        vec![(vec![0xfa], (at > now).then_some(at))]
    }

    pub fn cleared(&mut self) {
        self.queued_until = 0.0;
        self.start_at = 0.0;
    }

    pub fn stop(&mut self, now: f64) -> Vec<Timed> {
        if !self.running {
            return Vec::new();
        }
        self.running = false;
        self.beats.clear();
        vec![(vec![0xfc], (self.start_at > now).then_some(self.start_at))]
    }

    pub fn schedule(&mut self, now: f64) -> Vec<Timed> {
        if !self.running {
            return Vec::new();
        }
        if now - self.next_at > LATE_MS {
            self.next_at = now;
        }
        let mut out = Vec::new();
        while self.next_at < now + LOOKAHEAD_MS {
            if self.ticks % PPQN == 0.0 {
                self.beats.push_back(self.next_at);
            }
            out.push((vec![0xf8], Some(self.next_at)));
            self.ticks += 1.0;
            self.queued_until = self.next_at;
            self.next_at += self.tick_ms();
        }
        out
    }

    pub fn beats_reached(&mut self, now: f64) -> f64 {
        let mut n = 0.0;
        while self.beats.front().is_some_and(|b| *b <= now) {
            self.beats.pop_front();
            n += 1.0;
        }
        n
    }
}

#[derive(Debug, Clone, Default)]
pub struct ClockFollower {
    pub bpm: f64,
    pub playing: bool,
    pub ticks: f64,
    pub starts: u64,
    pub stops: u64,
    last_tick_at: Option<f64>,
    interval: f64,
}

impl ClockFollower {
    pub fn receive(&mut self, m: &Message, at: f64) {
        match *m {
            Message::Clock => {
                if let Some(last) = self.last_tick_at {
                    let dt = at - last;
                    if dt > 0.0 && dt < 250.0 {
                        self.interval =
                            if self.interval != 0.0 { self.interval + (dt - self.interval) / PPQN } else { dt };
                    }
                    if self.interval != 0.0 {
                        self.bpm = js_round((60_000.0 / (self.interval * PPQN)) * 10.0) / 10.0;
                    }
                }
                self.last_tick_at = Some(at);
                if self.playing {
                    self.ticks += 1.0;
                }
            }
            Message::Start => {
                self.playing = true;
                self.ticks = 0.0;
                self.starts += 1;
            }
            Message::Continue => {
                self.playing = true;
                self.starts += 1;
            }
            Message::Stop => {
                self.playing = false;
                self.stops += 1;
            }
            Message::SongPosition { beats } => self.ticks = f64::from(beats) * 6.0,
            _ => {}
        }
    }
}
