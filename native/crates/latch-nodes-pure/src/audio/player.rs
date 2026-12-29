//! `audio-player` (registry/audio/audio-player/node.ts): a clip played through Tone 15's
//! `Player`, loaded from a URL or recorded into it through PCM capture
//! (services/capture/pcmCapture.ts), with loop points, reverse, scrubbing, and pitch worked out
//! offline by bellows ([`crate::bellows::spectral`]).
//!
//! The node reads back what Tone keeps (`player.state`, `loaded`, the buffer's length), so the
//! port keeps it as Tone does, as tests/helpers/fakeAudio.ts has it: the player's
//! `StateTimeline` (Timeline.ts: a memory of 100 events, increasing, compared within a
//! microsecond), its `ToneBufferSource`s with their Web Audio sources (where each is, its rate
//! set at `now()`, its loop as the spec bounds it), each ending when the clock passes Tone's stop
//! timeout or the buffer's end, and its buffer, reversed in place while Reverse is on. The host is
//! told what Tone is told: the player made, its settings, its buffer as it holds it, and
//! `start`/`restart`/`stop` with the offset.
//!
//! The browser's work between frames lands where it does in the app:
//! - the clock moving on ends sources, at the frame's start ([`Players::frame_start`]);
//! - a pitch setting that held still 150 ms is worked out and swapped in after the frame's
//!   network answers, before the node runs (or before Stop, which waits for it);
//! - a fetched file is handed to the decoder, a capture's blocks arrive and a stopped capture
//!   finishes, before the node runs;
//! - a decoded file loads (and autoplays) and a capture's worklet is made after the frame
//!   ([`Players::after_frame`]).
//!
//! What it keeps is the app's: `playerState` and `samplerState` by node. A player state is held
//! as long as a load made for it is in flight: Tone calls the load's callbacks on it after Stop,
//! and a failure there still lets go of the player it had (the node's `onerror`).
//!
//! Not recorded: a wired URL that isn't a string (Tone sets it as the buffer itself, so the player
//! never loads; the port's player does the same), and a capture whose worklet finishes with nothing
//! to flush (it waits 200 ms, as `stopRaw` does).

use super::{Audio, audio_value};
use crate::bellows::spectral::pitch_shift_offline;
use indexmap::IndexMap;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_number};
use latch_value::{Map, Value, same_value, strict_eq};
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

/// Tone's lookahead: `Tone.now()` is the clock plus it (LATCH never sets it).
const LOOK_AHEAD: f64 = 0.1;
/// How long Pitch must hold still before the work starts.
const PITCH_SETTLE_MS: f64 = 150.0;
/// The longest clip pitch-shifted.
const MAX_PITCH_SECONDS: f64 = 60.0;
/// How long `stopRaw` waits for the worklet's last block.
const STOP_WAIT_MS: f64 = 200.0;
/// `MAX_WAV_SECONDS`: the longest take PCM capture keeps.
const MAX_WAV_SECONDS: f64 = 30.0 * 60.0;

// Tone's comparisons (core/util/Math.ts), within a microsecond.
const EPSILON: f64 = 1e-6;
fn eq(a: f64, b: f64) -> bool {
    (a - b).abs() < EPSILON
}
fn gt(a: f64, b: f64) -> bool {
    a > b + EPSILON
}
fn gte(a: f64, b: f64) -> bool {
    gt(a, b) || eq(a, b)
}
fn lt(a: f64, b: f64) -> bool {
    a + EPSILON < b
}

/// Tone's `assertRange` (core/util/Debug.ts).
fn assert_range(value: f64, gte: f64, lte: f64) -> Result<(), NodeError> {
    if gte <= value && value <= lte {
        Ok(())
    } else {
        Err(NodeError::new(format!(
            "Value must be within [{}, {}], got: {}",
            number_to_string(gte),
            number_to_string(lte),
            number_to_string(value)
        )))
    }
}

/// An `AudioBuffer`'s samples: its channels, all one length, at its rate.
#[derive(Clone)]
pub struct Clip {
    channels: Vec<Vec<f32>>,
    rate: f64,
}

impl Clip {
    fn len(&self) -> usize {
        self.channels.first().map_or(0, Vec::len)
    }

    fn duration(&self) -> f64 {
        self.len() as f64 / self.rate
    }

    /// As the fake logs a player's buffer: its channels one after another (`stride` frames each,
    /// `count` of them).
    fn value(&self) -> Value {
        let data: Vec<f32> = self.channels.iter().flatten().copied().collect();
        let mut m = Map::new();
        m.insert("data".into(), Value::F32(Arc::new(data)));
        m.insert("stride".into(), Value::Num(self.len() as f64));
        m.insert("count".into(), Value::Num(self.channels.len() as f64));
        m.insert("sampleRate".into(), Value::Num(self.rate));
        Value::Object(Arc::new(m))
    }

    /// The channels reversed in place (`ToneAudioBuffer`'s `_reverse`).
    fn flip(&mut self) {
        self.channels.iter_mut().for_each(|c| c.reverse());
    }
}

/// `regionOf` (logic.ts): the loop region in seconds, an end of 0 (or past the clip) the clip's end.
fn region_of(duration: f64, start: f64, end: f64) -> (f64, f64) {
    let s = js_min(js_max(0.0, start), js_max(0.0, duration - 0.001));
    let e = if end > s && end <= duration { end } else { duration };
    (s, e)
}

/// `playheadFraction` (logic.ts): where playback is, 0–1 of the clip.
fn playhead_fraction(elapsed: f64, offset: f64, rate: f64, duration: f64, lp: Option<(f64, f64)>) -> f64 {
    if duration <= 0.0 {
        return 0.0;
    }
    let mut t = offset + js_max(0.0, elapsed) * rate;
    if let Some((s, e)) = lp
        && e > s
        && t >= e
    {
        t = s + ((t - s) % (e - s));
    }
    js_min(1.0, js_max(0.0, t / duration))
}

// ── Tone's StateTimeline ────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq)]
enum Play {
    Started,
    Stopped,
}

struct Event {
    state: Play,
    time: f64,
    implicit_end: bool,
}

/// A Source's `_state`: `new StateTimeline('stopped')` (its first event, stopped at 0, added
/// before the memory and ordering are set), then a memory of 100 and increasing.
struct Timeline {
    events: Vec<Event>,
}

impl Timeline {
    fn new() -> Self {
        Timeline { events: vec![Event { state: Play::Stopped, time: 0.0, implicit_end: false }] }
    }

    /// `_search(time)`: the last event at or before `time`, within the epsilon.
    fn search(&self, time: f64) -> Option<usize> {
        let tl = &self.events;
        let len = tl.len();
        if len == 0 {
            return None;
        }
        if tl[len - 1].time <= time {
            return Some(len - 1);
        }
        let (mut beginning, mut end) = (0, len);
        while beginning < end {
            let mut mid = beginning + (end - beginning) / 2;
            let ev = tl[mid].time;
            if eq(ev, time) {
                for (i, e) in tl.iter().enumerate().skip(mid) {
                    if eq(e.time, time) {
                        mid = i;
                    } else {
                        break;
                    }
                }
                return Some(mid);
            } else if lt(ev, time) && tl.get(mid + 1).is_some_and(|n| gt(n.time, time)) {
                return Some(mid);
            } else if gt(ev, time) {
                end = mid;
            } else {
                beginning = mid + 1;
            }
        }
        None
    }

    fn get(&self, time: f64) -> Option<&Event> {
        self.search(time).map(|i| &self.events[i])
    }

    /// `getValueAtTime`.
    fn at(&self, time: f64) -> Play {
        self.get(time).map_or(Play::Stopped, |e| e.state)
    }

    /// `getNextState(state, time)`: from the event at or before `time` on.
    fn next(&self, state: Play, time: f64) -> Option<&Event> {
        let i = self.search(time)?;
        self.events[i..].iter().find(|e| e.state == state)
    }

    /// `setStateAtTime(state, time, { implicitEnd })`.
    fn set(&mut self, state: Play, time: f64, implicit_end: bool) -> Result<(), NodeError> {
        assert_range(time, 0.0, f64::INFINITY)?;
        if let Some(last) = self.events.last()
            && !gte(time, last.time)
        {
            return Err(NodeError::new("The time must be greater than or equal to the last scheduled time"));
        }
        self.events.push(Event { state, time, implicit_end });
        if self.events.len() > 100 {
            let diff = self.events.len() - 100;
            self.events.drain(..diff);
        }
        Ok(())
    }

    /// `cancel(after)`: every event from `after` on.
    fn cancel(&mut self, after: f64) {
        let len = self.events.len();
        if len > 1 {
            match self.search(after) {
                Some(mut index) => {
                    if eq(self.events[index].time, after) {
                        while index > 0 && eq(self.events[index - 1].time, after) {
                            index -= 1;
                        }
                        self.events.truncate(index);
                    } else {
                        self.events.truncate(index + 1);
                    }
                }
                None => self.events.clear(),
            }
        } else if len == 1 && gte(self.events[0].time, after) {
            self.events.clear();
        }
    }
}

// ── Tone's ToneBufferSource, and its Web Audio source ──────────────────────────────────────────

/// One of a player's sources: Tone's bookkeeping (its stop timeout, due at `now() + stopTime −
/// currentTime`), and where its Web Audio source is: from `play_at`, at `pos` as of `at`, at its
/// rate, with rates set for later.
struct Source {
    loops: bool,
    loop_start: f64,
    loop_end: f64,
    duration: f64,
    timeout_due: Option<f64>,
    source_started: bool,
    source_stopped: bool,
    ended: bool,
    play_at: f64,
    pos: f64,
    at: f64,
    rate: f64,
    rates: VecDeque<(f64, f64)>,
}

impl Source {
    fn new(duration: f64, loops: bool, loop_start: f64, loop_end: f64, rate: f64) -> Self {
        Source {
            loops,
            loop_start,
            loop_end,
            duration,
            timeout_due: None,
            source_started: false,
            source_stopped: false,
            ended: false,
            play_at: 0.0,
            pos: 0.0,
            at: 0.0,
            rate,
            rates: VecDeque::new(),
        }
    }

    /// `start(time, offset, duration)`.
    fn start(&mut self, time: f64, offset: f64, duration: Option<f64>, now: f64, clock: f64) {
        let mut at = js_max(offset, 0.0);
        if self.loops {
            let loop_end = if self.loop_end != 0.0 && !self.loop_end.is_nan() { self.loop_end } else { self.duration };
            let loop_duration = loop_end - self.loop_start;
            if gte(at, loop_end) {
                at = ((at - self.loop_start) % loop_duration) + self.loop_start;
            }
            if eq(at, self.duration) {
                at = 0.0;
            }
        }
        // The Web Audio source's loop end: Tone's, or the buffer's end.
        if self.loop_end == 0.0 || self.loop_end.is_nan() {
            self.loop_end = self.duration;
        }
        if lt(at, self.duration) {
            self.source_started = true;
            self.play_at = time;
            self.pos = at;
            self.at = time;
        }
        if let Some(d) = duration {
            self.stop(time + js_max(d, 0.0), now, clock);
        }
    }

    /// `stop(time)`: Tone's timeout, due `stopTime − currentTime` after `now()`.
    fn stop(&mut self, time: f64, now: f64, clock: f64) {
        self.timeout_due = Some(now + (js_max(time, now) - clock));
    }

    fn cancel_stop(&mut self) {
        self.timeout_due = None;
    }

    fn set_loop(&mut self, loops: bool) {
        self.loops = loops;
        if self.source_started {
            self.cancel_stop();
        }
    }

    /// The Web Audio source's loop, as the spec bounds it.
    fn region(&self) -> (f64, f64) {
        let end = js_min(self.loop_end, self.duration);
        if self.loop_start >= 0.0 && end > 0.0 && self.loop_start < end {
            (self.loop_start, end)
        } else {
            (0.0, self.duration)
        }
    }

    /// The source played on to `t`: whether it reached the buffer's end, not looping.
    fn play_to(&mut self, t: f64) -> bool {
        while self.at < t {
            if self.at < self.play_at {
                self.at = js_min(self.play_at, t);
                continue;
            }
            let next = match self.rates.front() {
                Some(&(when, _)) if when < t => js_max(when, self.at),
                _ => t,
            };
            let span = next - self.at;
            if !self.loops && self.rate > 0.0 && self.pos + span * self.rate >= self.duration {
                return true;
            }
            self.pos += span * self.rate;
            if self.loops {
                let (start, end) = self.region();
                if self.pos >= end && end > start {
                    self.pos = start + ((self.pos - start) % (end - start));
                }
            }
            self.at = next;
            if let Some(&(when, rate)) = self.rates.front()
                && when <= self.at
            {
                self.rate = rate;
                self.rates.pop_front();
            }
        }
        false
    }

    /// The clock now at `t`: whether Tone's timeout passed, or the source reached its end.
    fn advance(&mut self, t: f64, now: f64) -> bool {
        if self.ended {
            return false;
        }
        let timed_out = self.timeout_due.is_some_and(|due| due <= now);
        let reached_end = !timed_out && self.source_started && !self.source_stopped && self.play_to(t);
        if timed_out || reached_end {
            self.source_stopped = true;
            self.ended = true;
            return true;
        }
        false
    }
}

// ── Tone's Player ───────────────────────────────────────────────────────────────────────────────

/// A Tone `Player` and its `ToneAudioBuffer`.
struct TonePlayer {
    name: String,
    disposed: bool,
    autostart: bool,
    buffer: Option<Clip>,
    reversed: bool,
    loops: bool,
    loop_start: f64,
    loop_end: f64,
    rate: f64,
    state: Timeline,
    sources: Vec<Source>,
}

impl TonePlayer {
    fn new(name: String, autostart: bool, loops: bool, rate: f64) -> Self {
        TonePlayer {
            name,
            disposed: false,
            autostart,
            buffer: None,
            reversed: false,
            loops,
            loop_start: 0.0,
            loop_end: 0.0,
            rate,
            state: Timeline::new(),
            sources: Vec::new(),
        }
    }

    fn started(&self, now: f64) -> bool {
        self.state.at(now) == Play::Started
    }

    fn loaded(&self) -> bool {
        self.buffer.as_ref().is_some_and(|b| b.len() > 0)
    }

    fn duration(&self) -> f64 {
        self.buffer.as_ref().map_or(0.0, Clip::duration)
    }

    /// `player.buffer = b` (or the decoded file set): reversed in place if Reverse is on.
    fn set_buffer(&mut self, net: &mut dyn Net, mut clip: Clip) {
        if self.reversed {
            clip.flip();
        }
        net.audio_set(&self.name, "buffer", &clip.value());
        self.buffer = Some(clip);
    }

    /// A forward copy of what it holds (`snapshot`).
    fn snapshot(&self) -> Option<Clip> {
        let mut clip = self.buffer.clone().filter(|b| b.len() > 0)?;
        if self.reversed {
            clip.flip();
        }
        Some(clip)
    }

    fn set_reverse(&mut self, reverse: bool) {
        if self.reversed != reverse {
            self.reversed = reverse;
            if let Some(b) = self.buffer.as_mut() {
                b.flip();
            }
        }
    }

    fn set_loop(&mut self, loops: bool, now: f64) {
        if self.loops == loops {
            return;
        }
        self.loops = loops;
        for s in &mut self.sources {
            s.set_loop(loops);
        }
        if loops && let Some(stop) = self.state.next(Play::Stopped, now).map(|e| e.time) {
            self.state.cancel(stop);
        }
    }

    fn set_rate(&mut self, rate: f64, now: f64) {
        self.rate = rate;
        if let Some(stop) = self.state.next(Play::Stopped, now).filter(|e| e.implicit_end).map(|e| e.time) {
            self.state.cancel(stop);
            self.sources.iter_mut().for_each(Source::cancel_stop);
        }
        for s in &mut self.sources {
            s.rates.push_back((now, rate));
        }
    }

    fn set_loop_start(&mut self, t: f64) -> Result<(), NodeError> {
        self.loop_start = t;
        if self.loaded() {
            assert_range(t, 0.0, self.duration())?;
        }
        self.sources.iter_mut().for_each(|s| s.loop_start = t);
        Ok(())
    }

    fn set_loop_end(&mut self, t: f64) -> Result<(), NodeError> {
        self.loop_end = t;
        if self.loaded() {
            assert_range(t, 0.0, self.duration())?;
        }
        self.sources.iter_mut().for_each(|s| s.loop_end = t);
        Ok(())
    }

    /// `start(undefined, offset)`: Source.start at `now()`.
    fn start(&mut self, net: &mut dyn Net, offset: Option<f64>, clock: f64) -> Result<(), NodeError> {
        net.audio_call_with(&self.name, "start", &[offset.map_or(Value::Null, Value::Num)]);
        let now = clock + LOOK_AHEAD;
        let t = js_max(now, clock);
        if self.started(t) {
            let last = self.state.get(t).map_or(f64::NAN, |e| e.time);
            if !gt(t, last) {
                return Err(NodeError::new("Start time must be strictly greater than previous start time"));
            }
            self.state.cancel(t);
            self.state.set(Play::Started, t, false)?;
            self.restart_at(t, offset, clock)
        } else {
            self.state.set(Play::Started, t, false)?;
            self.start_source(t, offset, clock)
        }
    }

    /// `restart(undefined, offset)`.
    fn restart(&mut self, net: &mut dyn Net, offset: Option<f64>, clock: f64) -> Result<(), NodeError> {
        net.audio_call_with(&self.name, "restart", &[offset.map_or(Value::Null, Value::Num)]);
        self.restart_at(clock + LOOK_AHEAD, offset, clock)
    }

    /// Source.restart: only when started; the newest source stopped, a new one started.
    fn restart_at(&mut self, t: f64, offset: Option<f64>, clock: f64) -> Result<(), NodeError> {
        if !self.started(t) {
            return Ok(());
        }
        self.state.cancel(t);
        if let Some(s) = self.sources.last_mut() {
            s.stop(t, clock + LOOK_AHEAD, clock);
        }
        self.start_source(t, offset, clock)
    }

    /// `stop()`.
    fn stop(&mut self, net: &mut dyn Net, clock: f64) -> Result<(), NodeError> {
        net.audio_call(&self.name, "stop");
        let now = clock + LOOK_AHEAD;
        let t = js_max(now, clock);
        if self.started(t) || self.state.next(Play::Started, t).is_some() {
            for s in &mut self.sources {
                s.stop(t, now, clock);
            }
            self.state.cancel(t);
            self.state.set(Play::Stopped, t, false)?;
        }
        Ok(())
    }

    /// Player._start: a new source; without looping, the state's end at the clip's end.
    fn start_source(&mut self, t: f64, offset: Option<f64>, clock: f64) -> Result<(), NodeError> {
        let at = offset.unwrap_or(if self.loops { self.loop_start } else { 0.0 });
        let duration = js_max(self.duration() - at, 0.0) / self.rate;
        if !self.loaded() {
            return Err(NodeError::new("buffer is either not set or not loaded"));
        }
        if !self.loops {
            self.state.cancel(t + duration);
            self.state.set(Play::Stopped, t + duration, true)?;
        }
        let mut source = Source::new(self.duration(), self.loops, self.loop_start, self.loop_end, self.rate);
        let now = clock + LOOK_AHEAD;
        source.start(t, at, (!self.loops).then_some(duration), now, clock);
        self.sources.push(source);
        Ok(())
    }

    /// The clock moved on to `clock`: its sources' ends (`_onSourceEnd`).
    fn advance(&mut self, clock: f64) {
        let now = clock + LOOK_AHEAD;
        let mut i = 0;
        while i < self.sources.len() {
            if !self.sources[i].advance(clock, now) {
                i += 1;
                continue;
            }
            self.sources.remove(i);
            if self.sources.is_empty() && self.started(now) {
                self.state.cancel(now);
                let _ = self.state.set(Play::Stopped, now, false);
            }
        }
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        net.audio_dispose(&self.name);
        self.disposed = true;
        self.sources.clear();
        self.buffer = None;
    }
}

// ── What the node keeps ─────────────────────────────────────────────────────────────────────────

/// `playerState`'s entry.
struct PlayerState {
    url: Value,
    player: Option<u64>,
    loading: bool,
    error: Option<String>,
    pending_play: bool,
}

/// `samplerState`'s entry.
struct Sampler {
    serial: u64,
    original: Option<Arc<Clip>>,
    pitch: f64,
    pitch_job: u64,
    capture: Option<u64>,
    recording: bool,
    record_token: u64,
    was_started: bool,
    started_at: f64,
    start_offset: f64,
    last_position: Option<f64>,
    status: Option<String>,
    source_url: Value,
}

/// A Tone load in flight: the player's file fetched, then decoded.
struct Load {
    player: u64,
    state: u64,
    id: String,
    url: String,
    stage: Stage,
}

enum Stage {
    Fetch(Ticket),
    Decode(Ticket),
}

/// A pitched copy waiting for Pitch to hold still, and what `swapBuffer` reads of its frame.
struct PitchJob {
    id: String,
    sampler: u64,
    job: u64,
    player: u64,
    due_ms: f64,
    semitones: f64,
    source: Arc<Clip>,
    frame: Frame,
}

/// The frame's values the node's closures (`playhead`, `swapBuffer`) read.
#[derive(Clone, Copy)]
struct Frame {
    rate: f64,
    duration: f64,
    region: Option<(f64, f64)>,
}

/// PCM capture's worklet (services/capture/pcmCapture.ts).
pub(crate) const PCM_PROCESSOR: &str = "latch-pcm-tap";

/// A recording to start after the frame (`startPcmCapture`, its module loaded).
struct CaptureStart {
    id: String,
    sampler: u64,
    token: u64,
    source: Value,
}

/// A running PCM capture: its tap, its silent sink, what it taps, and what it has.
struct Capture {
    serial: u64,
    tap: String,
    sink: String,
    source: String,
    left: Vec<f32>,
    right: Vec<f32>,
    rate: f64,
    stop: Option<StopWait>,
}

/// `stopRaw`, waiting for the worklet's last block (or 200 ms), then what the node does with it.
struct StopWait {
    /// When it was asked: a block taken in that frame came before (the frame's blocks, which the
    /// host hands over after a Stop that, in the app, came after them).
    at_ms: f64,
    due_ms: f64,
    arrived: bool,
    then: Option<(String, u64)>,
}

/// The Audio Players' state, kept with the audio graph's.
#[derive(Default)]
pub struct Players {
    /// `playerState`: node to the state it has now.
    states: IndexMap<String, u64>,
    /// Player states, those Stop let go of kept while a load made for them is in flight.
    objects: HashMap<u64, PlayerState>,
    /// `samplerState`.
    samplers: IndexMap<String, Sampler>,
    /// Tone's players, by serial (disposed ones kept for the loads and states naming them).
    tone: HashMap<u64, TonePlayer>,
    loads: Vec<Load>,
    jobs: Vec<PitchJob>,
    starts: Vec<CaptureStart>,
    captures: Vec<Capture>,
    serial: u64,
    now_ms: f64,
}

impl Players {
    fn next(&mut self) -> u64 {
        self.serial += 1;
        self.serial
    }

    fn alive(&self, player: u64) -> bool {
        self.tone.get(&player).is_some_and(|p| !p.disposed)
    }

    /// The frame starts at `now_ms`, the audio clock at the frame's time: its sources' ends.
    pub(super) fn frame_start(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.now_ms = now_ms;
        let clock = net.audio_time();
        for p in self.tone.values_mut().filter(|p| !p.disposed) {
            p.advance(clock);
        }
    }

    /// What lands before the node runs: the fetched files handed to the decoder, the captures'
    /// blocks (and a stopped one's end), then the pitched copies due.
    fn before_run(&mut self, nodes: &mut IndexMap<String, String>, net: &mut dyn Net) -> Result<(), NodeError> {
        self.pump_captures(nodes, net);
        self.pump_fetches(nodes, net);
        self.land_jobs(net)
    }

    fn pump_fetches(&mut self, nodes: &mut IndexMap<String, String>, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.loads.len() {
            let Stage::Fetch(ticket) = self.loads[i].stage else {
                i += 1;
                continue;
            };
            let failed = match net.fetched(ticket) {
                None => None,
                Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                    let rate = net.audio_sample_rate();
                    self.loads[i].stage = Stage::Decode(net.audio_decode(&body, rate));
                    None
                }
                Some(Fetched::Response { .. }) => Some(format!("could not load url: {}", self.loads[i].url)),
                Some(Fetched::Failed(m)) => Some(m),
                Some(Fetched::TimedOut) => Some("The operation was aborted.".to_owned()),
            };
            match failed {
                Some(msg) => {
                    let load = self.loads.remove(i);
                    self.failed(nodes, net, &load, msg);
                }
                None => i += 1,
            }
        }
    }

    /// The node's `onerror`, on the state the player was made for.
    fn failed(&mut self, nodes: &mut IndexMap<String, String>, net: &mut dyn Net, load: &Load, msg: String) {
        let Some(state) = self.objects.get_mut(&load.state) else { return };
        state.error = Some(msg);
        state.loading = false;
        state.pending_play = false;
        if state.player == Some(load.player) {
            state.player = None;
            nodes.shift_remove(&load.id);
            if let Some(p) = self.tone.get_mut(&load.player) {
                p.dispose(net);
            }
        }
    }

    /// The pitched copies whose 150 ms have passed, swapped in if still wanted.
    fn land_jobs(&mut self, net: &mut dyn Net) -> Result<(), NodeError> {
        let now_ms = self.now_ms;
        let due: Vec<PitchJob> = {
            let (due, wait) = std::mem::take(&mut self.jobs).into_iter().partition(|j| j.due_ms <= now_ms);
            self.jobs = wait;
            due
        };
        let clock = net.audio_time();
        for job in due {
            let current = |s: &Self| {
                s.samplers.get(&job.id).is_some_and(|x| x.serial == job.sampler && x.pitch_job == job.job)
                    && s.alive(job.player)
            };
            if !current(self) {
                continue;
            }
            let pitched = Clip {
                channels: job
                    .source
                    .channels
                    .iter()
                    .map(|c| {
                        let mut out = pitch_shift_offline(c, job.semitones);
                        out.resize(c.len(), 0.0);
                        out
                    })
                    .collect(),
                rate: job.source.rate,
            };
            let (Some(sampler), Some(player)) = (self.samplers.get_mut(&job.id), self.tone.get_mut(&job.player)) else {
                continue;
            };
            swap_buffer(player, sampler, net, pitched, job.frame, clock)?;
        }
        Ok(())
    }

    /// The captures' blocks since last asked; a stopped one whose last block came (or whose wait
    /// ran out) torn down and joined, and handed to its node.
    fn pump_captures(&mut self, nodes: &mut IndexMap<String, String>, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.captures.len() {
            let cap = &mut self.captures[i];
            for post in net.audio_received(&cap.tap) {
                let Value::Array(parts) = &post else { continue };
                let (Some(Value::F32(l)), Some(Value::F32(r))) = (parts.first(), parts.get(1)) else { continue };
                if cap.left.len() as f64 >= MAX_WAV_SECONDS * cap.rate {
                    continue;
                }
                cap.left.extend_from_slice(l);
                cap.right.extend_from_slice(r);
                if let Some(stop) = cap.stop.as_mut()
                    && self.now_ms > stop.at_ms
                {
                    stop.arrived = true;
                }
            }
            let done = cap.stop.as_ref().is_some_and(|s| s.arrived || s.due_ms <= self.now_ms);
            if !done {
                i += 1;
                continue;
            }
            let cap = self.captures.remove(i);
            net.audio_disconnect(&cap.source, Some(&cap.tap));
            net.audio_disconnect(&cap.tap, None);
            net.audio_dispose(&cap.sink);
            if let Some((id, sampler)) = cap.stop.and_then(|s| s.then) {
                self.recorded(nodes, net, &id, sampler, cap.left, cap.right, cap.rate);
            }
        }
    }

    /// A take finished for node `id`: into its player (a new one if it has none).
    #[allow(clippy::too_many_arguments)]
    fn recorded(
        &mut self,
        nodes: &mut IndexMap<String, String>,
        net: &mut dyn Net,
        id: &str,
        sampler: u64,
        left: Vec<f32>,
        right: Vec<f32>,
        rate: f64,
    ) {
        let Some(s) = self.samplers.get_mut(id).filter(|s| s.serial == sampler) else { return };
        if left.is_empty() {
            return;
        }
        s.original = None;
        s.pitch = 0.0;
        s.pitch_job += 1;
        let Some(&state_serial) = self.states.get(id) else { return };
        let player = self.objects[&state_serial].player.filter(|p| self.alive(*p));
        let player = match player {
            Some(p) => p,
            None => {
                let name = net.audio_new("Player", &Value::Object(Arc::new(Map::new())));
                let serial = self.next();
                nodes.insert(id.to_owned(), name.clone());
                self.tone.insert(serial, TonePlayer::new(name, false, false, 1.0));
                serial
            }
        };
        if let Some(p) = self.tone.get_mut(&player) {
            p.set_buffer(net, Clip { channels: vec![left, right], rate });
        }
        let state = self.objects.get_mut(&state_serial).expect("a node's player state");
        state.player = Some(player);
        state.loading = false;
        state.error = None;
    }

    /// After the frame: the captures asked for started (their worklet made), then the decoded
    /// files loaded into their players.
    pub(super) fn after_frame(&mut self, nodes: &mut IndexMap<String, String>, net: &mut dyn Net) {
        if !self.starts.is_empty() {
            match net.audio_module(PCM_PROCESSOR) {
                Ok(true) => {
                    for start in std::mem::take(&mut self.starts) {
                        self.start_capture(net, start);
                    }
                }
                Ok(false) => {}
                Err(_) => {
                    for start in std::mem::take(&mut self.starts) {
                        self.capture_failed(&start);
                    }
                }
            }
        }
        let clock = net.audio_time();
        let mut i = 0;
        while i < self.loads.len() {
            let Stage::Decode(ticket) = self.loads[i].stage else {
                i += 1;
                continue;
            };
            let Some(decoded) = net.audio_decoded(ticket) else {
                i += 1;
                continue;
            };
            let load = self.loads.remove(i);
            match decoded {
                Err(msg) => self.failed(nodes, net, &load, msg),
                Ok(audio) => {
                    let alive = self.alive(load.player);
                    if alive && let Some(p) = self.tone.get_mut(&load.player) {
                        p.set_buffer(net, Clip { channels: audio.channels, rate: audio.sample_rate });
                    }
                    // The node's `onload`, then the player's autostart.
                    if let Some(state) = self.objects.get_mut(&load.state) {
                        state.loading = false;
                    }
                    let started = match self.tone.get_mut(&load.player) {
                        Some(p) if alive && p.autostart => p.start(net, None, clock),
                        _ => Ok(()),
                    };
                    if let Err(e) = started {
                        self.failed(nodes, net, &load, e.0);
                    }
                }
            }
        }
        self.prune();
    }

    /// `startPcmCapture` rejected: said on the node, if it's still the recording it asked for.
    fn capture_failed(&mut self, start: &CaptureStart) {
        if let Some(s) = self.samplers.get_mut(&start.id).filter(|s| s.serial == start.sampler)
            && s.record_token == start.token
        {
            s.recording = false;
            s.status = Some("can't record: audio hasn't started".into());
        }
    }

    /// `startPcmCapture(source)`: the tap and a silent sink to pull it, the source into it.
    fn start_capture(&mut self, net: &mut dyn Net, start: CaptureStart) {
        let mut opts = Map::new();
        opts.insert("processor".into(), Value::Str(PCM_PROCESSOR.into()));
        let tap = net.audio_new("worklet", &Value::Object(Arc::new(opts)));
        let sink = net.audio_new("Gain", &Value::Num(0.0));
        net.audio_connect(&sink, "destination", 0, 0);
        let rate = net.audio_sample_rate();
        // `Tone.connect(source, tap)` throws for what isn't an audio node: the capture rejects.
        let Some(source) = super::audio_node(&start.source).map(str::to_owned) else {
            self.capture_failed(&start);
            return;
        };
        net.audio_connect(&source, &tap, 0, 0);
        net.audio_connect(&tap, &sink, 0, 0);
        let serial = self.next();
        let mut cap = Capture { serial, tap, sink, source, left: Vec::new(), right: Vec::new(), rate, stop: None };
        match self.samplers.get_mut(&start.id) {
            Some(s) if s.serial == start.sampler && s.recording && s.record_token == start.token => {
                s.capture = Some(serial);
            }
            // Stopped (or Stop, or a newer Record) while it started.
            _ => stop_raw(&mut cap, net, self.now_ms, None),
        }
        self.captures.push(cap);
    }

    /// Player states and players nothing names any more.
    fn prune(&mut self) {
        let named: Vec<u64> = self.states.values().copied().chain(self.loads.iter().map(|l| l.state)).collect();
        self.objects.retain(|k, _| named.contains(k));
        let players: Vec<u64> = self
            .objects
            .values()
            .filter_map(|s| s.player)
            .chain(self.loads.iter().map(|l| l.player))
            .chain(self.jobs.iter().map(|j| j.player))
            .collect();
        self.tone.retain(|k, p| !p.disposed || players.contains(k));
    }

    /// Before Stop or a delete: the pitched copies due land (Stop waits for them).
    pub(super) fn settle(&mut self, net: &mut dyn Net) {
        let _ = self.land_jobs(net);
    }

    /// `disposeAllAudioNodes`'s and `gcAudioState`'s players, after `audioNodes`: each disposed
    /// again.
    pub(super) fn dispose_players(&mut self, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let gone: Vec<(String, u64)> =
            self.states.iter().filter(|(id, _)| !valid(id)).map(|(id, s)| (id.clone(), *s)).collect();
        for (id, serial) in gone {
            if let Some(p) = self.objects.get(&serial).and_then(|s| s.player)
                && let Some(p) = self.tone.get_mut(&p)
            {
                p.dispose(net);
            }
            self.states.shift_remove(&id);
        }
        self.prune();
    }

    /// The sampler states' dispose (Stop, delete): a recording stops, its take kept by no one.
    pub(super) fn dispose_samplers(&mut self, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let gone: Vec<String> = self.samplers.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            if let Some(s) = self.samplers.shift_remove(&id)
                && let Some(c) = s.capture
                && let Some(cap) = self.captures.iter_mut().find(|c2| c2.serial == c)
            {
                stop_raw(cap, net, self.now_ms, None);
            }
        }
        self.jobs.retain(|j| valid(&j.id));
    }
}

/// `stopRaw()`: the worklet asked for its partial block; done when that comes, or in 200 ms.
fn stop_raw(cap: &mut Capture, net: &mut dyn Net, now_ms: f64, then: Option<(String, u64)>) {
    if cap.stop.is_some() {
        return;
    }
    net.audio_post(&cap.tap, &Value::Str("stop".into()));
    cap.stop = Some(StopWait { at_ms: now_ms, due_ms: now_ms + STOP_WAIT_MS, arrived: false, then });
}

/// `startAt(offset)`: a restart when playing, else a start, and the playhead tracked from it.
fn start_at(p: &mut TonePlayer, s: &mut Sampler, net: &mut dyn Net, offset: f64, clock: f64) -> Result<(), NodeError> {
    let now = clock + LOOK_AHEAD;
    if p.started(now) {
        p.restart(net, Some(offset), clock)?;
    } else {
        p.start(net, Some(offset), clock)?;
    }
    s.started_at = now;
    s.start_offset = offset;
    s.was_started = true;
    Ok(())
}

/// `swapBuffer(b)`: a new buffer in; a playing clip carries on from where it is.
fn swap_buffer(
    p: &mut TonePlayer,
    s: &mut Sampler,
    net: &mut dyn Net,
    clip: Clip,
    frame: Frame,
    clock: f64,
) -> Result<(), NodeError> {
    let now = clock + LOOK_AHEAD;
    let at = if p.started(now) {
        playhead_fraction(now - s.started_at, s.start_offset, frame.rate, frame.duration, frame.region) * frame.duration
    } else {
        -1.0
    };
    p.set_buffer(net, clip);
    if at >= 0.0 {
        let to = js_min(at, js_max(0.0, p.duration() - 0.001));
        start_at(p, s, net, to, clock)?;
    }
    Ok(())
}

/// `if (lastWritten differs) target[key] = value` (`setProp`, `setParam`): whether it was set.
fn written(audio: &mut Audio, net: &mut dyn Net, node: &str, what: &'static str, value: &Value) -> bool {
    let knobs = audio.knobs.entry(node.to_owned()).or_default();
    if knobs.written.get(what).is_some_and(|w| same_value(w, value)) {
        return false;
    }
    net.audio_set(node, what, value);
    knobs.written.insert(what, value.clone());
    true
}

/// `audio-player`.
#[derive(Default)]
pub struct AudioPlayer;

impl Node for AudioPlayer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let url = match (ctx.input("url"), ctx.control("url")) {
            (v, _) if !v.is_nullish() => v.clone(),
            (_, v) if !v.is_nullish() => v.clone(),
            _ => Value::Str(String::new()),
        };
        let play_in = ctx.input("play").clone();
        let play = ctx.rising_edge("play", &play_in);
        let stop_in = ctx.input("stop").clone();
        let stop = ctx.rising_edge("stop", &stop_in);
        let loop_v = ctx.control_or("loop", Value::Bool(false));
        let volume = ctx.control_or("volume", Value::Num(0.0));
        let rate_v = ctx.control_or("playbackRate", Value::Num(1.0));
        let autoplay = ctx.control_or("autoplay", Value::Bool(false));
        let reverse = ctx.bool("reverse", false);
        let (loop_start, loop_end) = (ctx.num("loopStart", 0.0), ctx.num("loopEnd", 0.0));
        let pitch = js_round(ctx.num("pitch", 0.0));
        let position = ctx.input("position").clone();
        let record_in = ctx.input("record").clone();
        let record_edge = ctx.rising_edge("record", &record_in);
        let record_from = ctx.input("audio").clone();
        let now_ms = ctx.total_time * 1000.0;
        let loops = loop_v.truthy();
        let rate = to_number(&rate_v);

        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else {
            return Err(NodeError::new("Audio Player needs the audio host"));
        };
        let clock = net.audio_time();
        let now = clock + LOOK_AHEAD;
        audio.players.now_ms = now_ms;
        audio.players.before_run(&mut audio.nodes, net)?;

        let players = &mut audio.players;
        if !players.states.contains_key(&id) {
            let serial = players.next();
            players.objects.insert(
                serial,
                PlayerState {
                    url: Value::Str(String::new()),
                    player: None,
                    loading: false,
                    error: None,
                    pending_play: false,
                },
            );
            players.states.insert(id.clone(), serial);
        }
        let state_serial = players.states[&id];

        // A player disposed elsewhere: loaded again.
        let held = players.objects[&state_serial].player;
        if let Some(p) = held
            && !players.alive(p)
        {
            let state = players.objects.get_mut(&state_serial).expect("the node's state");
            state.player = None;
            state.url = Value::Str(String::new());
            audio.nodes.shift_remove(&id);
        }

        // A new URL: a new player, loading it.
        if url.truthy() && !strict_eq(&url, &players.objects[&state_serial].url) {
            let old = {
                let state = players.objects.get_mut(&state_serial).expect("the node's state");
                state.url = url.clone();
                state.loading = true;
                state.error = None;
                state.pending_play = false;
                state.player.take()
            };
            if let Some(old) = old {
                if let Some(p) = players.tone.get_mut(&old) {
                    p.dispose(net);
                }
                audio.nodes.shift_remove(&id);
            }
            let mut opts = Map::new();
            opts.insert("url".into(), url.clone());
            opts.insert("loop".into(), loop_v.clone());
            opts.insert("volume".into(), volume.clone());
            opts.insert("playbackRate".into(), rate_v.clone());
            opts.insert("autostart".into(), autoplay.clone());
            let name = net.audio_new("Player", &Value::Object(Arc::new(opts)));
            let serial = players.next();
            players.tone.insert(serial, TonePlayer::new(name.clone(), autoplay.truthy(), loops, rate));
            // Tone fetches a URL; anything else it holds as the buffer itself, which never loads.
            if let Value::Str(u) = &url {
                let ticket = net.fetch(Request {
                    url: u.clone(),
                    method: Value::Undefined,
                    headers: Value::Undefined,
                    body: None,
                    timeout: Value::Undefined,
                });
                players.loads.push(Load {
                    player: serial,
                    state: state_serial,
                    id: id.clone(),
                    url: u.clone(),
                    stage: Stage::Fetch(ticket),
                });
            }
            players.objects.get_mut(&state_serial).expect("the node's state").player = Some(serial);
            audio.nodes.insert(id.clone(), name);
        }

        let players = &mut audio.players;
        let state_url = players.objects[&state_serial].url.clone();
        let player = players.objects[&state_serial].player;
        if !players.samplers.contains_key(&id) {
            let serial = players.next();
            players.samplers.insert(
                id.clone(),
                Sampler {
                    serial,
                    original: None,
                    pitch: 0.0,
                    pitch_job: 0,
                    capture: None,
                    recording: false,
                    record_token: 0,
                    was_started: false,
                    started_at: 0.0,
                    start_offset: 0.0,
                    last_position: None,
                    status: None,
                    source_url: Value::Str(String::new()),
                },
            );
        }
        let now_ms = players.now_ms;
        let sampler = players.samplers.get_mut(&id).expect("the node's sampler");
        if !strict_eq(&sampler.source_url, &state_url) {
            sampler.source_url = state_url;
            sampler.original = None;
            sampler.pitch = 0.0;
            sampler.pitch_job += 1;
            sampler.status = None;
        }

        // Recording from Record from.
        if record_edge || (stop && sampler.recording) {
            if !sampler.recording && !stop {
                if !record_from.truthy() {
                    sampler.status = Some("wire a sound into Record from first".into());
                } else {
                    sampler.recording = true;
                    sampler.status = None;
                    sampler.record_token += 1;
                    let start = CaptureStart {
                        id: id.clone(),
                        sampler: sampler.serial,
                        token: sampler.record_token,
                        source: record_from,
                    };
                    players.starts.push(start);
                    // Its worklet's loading starts here.
                    let _ = net.audio_module(PCM_PROCESSOR);
                }
            } else if sampler.recording {
                sampler.recording = false;
                sampler.record_token += 1;
                let then = (id.clone(), sampler.serial);
                if let Some(c) = sampler.capture.take()
                    && let Some(cap) = players.captures.iter_mut().find(|cap| cap.serial == c)
                {
                    stop_raw(cap, net, now_ms, Some(then));
                }
            }
        }

        let mut where_ = 0.0;
        let mut out_player = Value::Null;
        let mut playing = false;
        let mut duration_out = 0.0;
        if let Some(ps) = player {
            let name = players.tone[&ps].name.clone();
            out_player = audio_value(Some(name.clone()));
            if written(audio, net, &name, "loop", &loop_v) {
                audio.players.tone.get_mut(&ps).expect("the player").set_loop(loops, now);
            }
            written(audio, net, &name, "volume", &volume);
            if written(audio, net, &name, "playbackRate", &rate_v) {
                audio.players.tone.get_mut(&ps).expect("the player").set_rate(rate, now);
            }
            if written(audio, net, &name, "reverse", &Value::Bool(reverse)) {
                audio.players.tone.get_mut(&ps).expect("the player").set_reverse(reverse);
            }
            let duration = audio.players.tone[&ps].duration();
            let region = region_of(duration, loop_start, loop_end);
            let buf_region = if reverse { (duration - region.1, duration - region.0) } else { region };
            if written(audio, net, &name, "loopStart", &Value::Num(buf_region.0)) {
                audio.players.tone.get_mut(&ps).expect("the player").set_loop_start(buf_region.0)?;
            }
            if written(audio, net, &name, "loopEnd", &Value::Num(buf_region.1)) {
                audio.players.tone.get_mut(&ps).expect("the player").set_loop_end(buf_region.1)?;
            }
            let frame = Frame { rate, duration, region: loops.then_some(buf_region) };
            let to_buffer = |clip: f64| if reverse { js_max(0.0, duration - clip - 0.001) } else { clip };

            let players = &mut audio.players;
            let (Some(p), Some(s)) = (players.tone.get_mut(&ps), players.samplers.get_mut(&id)) else {
                unreachable!("the node's player and sampler")
            };
            if p.loaded() && pitch != s.pitch {
                s.pitch = pitch;
                s.status = None;
                s.pitch_job += 1;
                if pitch == 0.0 {
                    if let Some(orig) = s.original.clone() {
                        swap_buffer(p, s, net, Clip::clone(&orig), frame, clock)?;
                    }
                } else {
                    if s.original.is_none() && duration <= MAX_PITCH_SECONDS {
                        s.original = p.snapshot().map(Arc::new);
                    }
                    match s.original.clone() {
                        Some(orig) if orig.duration() <= MAX_PITCH_SECONDS => players.jobs.push(PitchJob {
                            id: id.clone(),
                            sampler: s.serial,
                            job: s.pitch_job,
                            player: ps,
                            due_ms: now_ms + PITCH_SETTLE_MS,
                            semitones: pitch,
                            source: orig,
                            frame,
                        }),
                        _ => {
                            s.status =
                                Some(format!("pitch works on clips up to {} s", number_to_string(MAX_PITCH_SECONDS)))
                        }
                    }
                }
            }

            // Scrub: a jump when Position changes (its first value only marks it).
            if let Value::Num(pos) = position
                && duration > 0.0
            {
                match s.last_position {
                    None => s.last_position = Some(pos),
                    Some(last) if pos != last => {
                        s.last_position = Some(pos);
                        start_at(p, s, net, to_buffer(js_min(js_max(pos, 0.0), 0.999) * duration), clock)?;
                    }
                    Some(_) => {}
                }
            }

            let state = players.objects.get_mut(&state_serial).expect("the node's state");
            if play {
                state.pending_play = true;
            }
            if stop {
                state.pending_play = false;
                if p.started(now) {
                    p.stop(net, clock)?;
                }
            }
            if state.pending_play && p.loaded() {
                state.pending_play = false;
                if !p.started(now) {
                    start_at(p, s, net, if loops { buf_region.0 } else { 0.0 }, clock)?;
                }
            }

            // A start the node didn't make (Autoplay on load): tracked from where Tone began.
            let started = p.started(now);
            if started && !s.was_started {
                s.started_at = now;
                s.start_offset = if loops { buf_region.0 } else { 0.0 };
            }
            s.was_started = started;

            playing = started;
            duration_out = p.duration();
            if started {
                let dur = duration_out;
                let region = region_of(dur, loop_start, loop_end);
                let buf = if reverse { (dur - region.1, dur - region.0) } else { region };
                let f = playhead_fraction(now - s.started_at, s.start_offset, rate, dur, loops.then_some(buf));
                where_ = if reverse { 1.0 - f } else { f };
            }
        }

        let players = &audio.players;
        let state = &players.objects[&state_serial];
        let sampler = &players.samplers[&id];
        let error = state.error.clone().or_else(|| sampler.status.clone()).map_or(Value::Null, Value::Str);
        Ok(outputs([
            ("audio", out_player),
            ("playing", Value::Bool(playing)),
            ("duration", Value::Num(duration_out)),
            ("loading", Value::Bool(state.loading)),
            ("error", error),
            ("position", Value::Num(where_)),
            ("recording", Value::Bool(sampler.recording)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<AudioPlayer>("audio-player").parity(Parity::Exact)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timeline_keeps_tones_order() {
        let mut t = Timeline::new();
        t.set(Play::Started, 1.4, false).unwrap();
        t.set(Play::Stopped, 1.65, true).unwrap();
        assert!(t.at(1.5) == Play::Started);
        assert!(t.at(1.8) == Play::Stopped);
        // A passed implicit end is the next stop Tone finds, and cancelling it plays on.
        assert!(t.next(Play::Stopped, 1.8).is_some_and(|e| e.implicit_end));
        t.cancel(1.65);
        assert!(t.at(1.8) == Play::Started);
        assert!(t.set(Play::Stopped, 1.0, false).is_err());
    }

    #[test]
    fn the_loop_region_and_playhead_are_the_nodes() {
        assert_eq!(region_of(0.25, 0.05, 0.2), (0.05, 0.2));
        assert_eq!(region_of(0.25, 0.3, 0.1), (0.249, 0.25));
        // 0.3 % 0.25 is a hair under 0.05 in doubles.
        assert!((playhead_fraction(0.3, 0.0, 1.0, 0.25, Some((0.0, 0.25))) - 0.2).abs() < 1e-12);
        assert_eq!(playhead_fraction(1.0, 0.0, 1.0, 0.25, None), 1.0);
    }
}
