//! Looper (registry/audio/looper/node.ts and logic.ts) on its worklet (services/audio/looper.ts):
//! the host runs the loop; the node sends it commands ([`Net::audio_post`]) and reads where it is
//! from what it reports back ([`Net::audio_received`]).

use super::audio_value;
use super::tap::rewire;
use super::tone::options;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, to_number};
use latch_value::object::get as prop;

const PROCESSOR: &str = "latch-looper";

#[derive(Clone, Copy, PartialEq, Debug)]
enum Trigger {
    Record,
    Overdub,
    Play,
    Clear,
}

/// `TRIGGERS`, in the order they're read.
const TRIGGERS: [(Trigger, &str); 4] =
    [(Trigger::Clear, "clear"), (Trigger::Record, "record"), (Trigger::Overdub, "overdub"), (Trigger::Play, "play")];

#[derive(Clone, Copy, PartialEq, Debug)]
enum Action {
    Record,
    Close,
    Overdub,
    Play,
    Stop,
    Clear,
}

impl Action {
    /// The command it sends.
    fn cmd(self) -> &'static str {
        match self {
            Action::Record => "record",
            Action::Close => "close",
            Action::Overdub => "overdub",
            Action::Play => "play",
            Action::Stop => "stop",
            Action::Clear => "clear",
        }
    }
}

/// `nextAction(mode, trigger)`: what a trigger does in a mode.
fn next_action(mode: &str, trigger: Trigger) -> Option<Action> {
    match trigger {
        Trigger::Clear => (mode != "empty").then_some(Action::Clear),
        // One button: start the first take, end it, then toggle overdub over the loop.
        Trigger::Record => Some(match mode {
            "empty" => Action::Record,
            "recording" => Action::Close,
            "playing" | "stopped" => Action::Overdub,
            _ => Action::Play,
        }),
        Trigger::Overdub => match mode {
            "playing" | "stopped" => Some(Action::Overdub),
            "overdubbing" => Some(Action::Play),
            "recording" => Some(Action::Close),
            _ => None,
        },
        Trigger::Play => match mode {
            "playing" | "overdubbing" => Some(Action::Stop),
            "stopped" => Some(Action::Play),
            "recording" => Some(Action::Close),
            _ => None,
        },
    }
}

/// `barSecondsFrom(ms)`: a bar's length from two Bar triggers `ms` apart; 0 when implausible.
fn bar_seconds_from(ms: f64) -> f64 {
    let s = ms / 1000.0;
    if (0.2..=16.0).contains(&s) { s } else { 0.0 }
}

/// `BarClock`: the bar length measured from a Metronome's Bar triggers.
#[derive(Clone, Copy, Debug)]
struct BarClock {
    first: f64,
    last: f64,
    bars: f64,
    seconds: f64,
}

impl Default for BarClock {
    /// `newBarClock()`.
    fn default() -> Self {
        BarClock { first: -1.0, last: -1.0, bars: 0.0, seconds: 0.0 }
    }
}

impl BarClock {
    /// `countBar(c, now)`: a Bar trigger at engine time `now`. A tempo change starts over.
    fn count(self, now: f64) -> Self {
        if self.last < 0.0 {
            return BarClock { first: now, last: now, bars: 0.0, seconds: 0.0 };
        }
        let interval = now - self.last;
        if bar_seconds_from(interval * 1000.0) == 0.0 {
            return BarClock { first: now, last: now, bars: 0.0, seconds: 0.0 };
        }
        // More than a quarter off the average: the tempo changed (or the metronome restarted).
        if self.seconds != 0.0 && (interval - self.seconds).abs() > self.seconds * 0.25 {
            return BarClock { first: self.last, last: now, bars: 1.0, seconds: interval };
        }
        let bars = self.bars + 1.0;
        BarClock { first: self.first, last: now, bars, seconds: (now - self.first) / bars }
    }

    /// `barLength(c, now)`: 0 when no bar arrived for four bars (unplugged).
    fn length(&self, now: f64) -> f64 {
        if self.seconds != 0.0 && now - self.last < self.seconds * 4.0 { self.seconds } else { 0.0 }
    }
}

/// `createLooper()`'s looper: its worklet node, the Gain it plays through, what feeds it, and
/// what it last reported (`status`).
struct Looper {
    node: String,
    output: String,
    input: Option<String>,
    rate: f64,
    mode: String,
    len: f64,
    pos: f64,
}

impl Looper {
    fn new(net: &mut dyn Net, max_seconds: f64) -> Self {
        let rate = net.audio_sample_rate();
        let max_frames = js_round(js_max(1.0, max_seconds) * rate);
        let arg = options(&[("processor", Value::from(PROCESSOR)), ("maxFrames", Value::Num(max_frames))]);
        let node = net.audio_new("worklet", &arg);
        let output = net.audio_new("Gain", &Value::Num(1.0));
        net.audio_connect(&node, &output, 0, 0);
        Looper { node, output, input: None, rate, mode: "empty".into(), len: 0.0, pos: 0.0 }
    }

    /// Its port's messages since: each a report `{ mode, len, pos }`, the latest standing.
    fn take_reports(&mut self, net: &mut dyn Net) {
        for m in net.audio_received(&self.node) {
            if let Value::Str(mode) = &*prop(&m, "mode") {
                self.mode = mode.clone();
            }
            self.len = to_number(&prop(&m, "len"));
            self.pos = to_number(&prop(&m, "pos"));
        }
    }

    /// `send(cmd, extra)`.
    fn send(&self, net: &mut dyn Net, cmd: &str, extra: Option<(&str, Value)>) {
        let mut fields = vec![("cmd", Value::from(cmd))];
        fields.extend(extra);
        net.audio_post(&self.node, &options(&fields));
    }

    /// `close(barSeconds)`: snapped to whole bars when `barSeconds` > 0.
    fn close(&self, net: &mut dyn Net, bar_seconds: f64) {
        let frames = if bar_seconds > 0.0 { js_round(bar_seconds * self.rate) } else { 0.0 };
        self.send(net, "close", Some(("barFrames", Value::Num(frames))));
    }

    /// `dispose()`: unplugged, the worklet told to let its buffer go, let go of; its Gain disposed.
    fn dispose(mut self, net: &mut dyn Net) {
        rewire(net, &mut self.input, &Value::Null, &self.node);
        self.send(net, "dispose", None);
        net.audio_disconnect(&self.node, None);
        net.audio_dispose(&self.output);
    }
}

/// A Looper's `looperState`.
#[derive(Default)]
pub struct LooperNode {
    looper: Option<Looper>,
    /// Asked for this frame, holding this many seconds: made after it (`createLooper`'s promise).
    asked: Option<f64>,
    /// Why there's no looper (`s.error`).
    error: Option<String>,
    bars: BarClock,
    /// Triggers that arrived while the worklet was starting (applied in order once it's ready).
    queued: Vec<Trigger>,
}

impl Node for LooperNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // The app makes its looper after the frame that asks (the worklet loads asynchronously):
        // asked for here, made after the frame, and used from the next.
        let ready = self.looper.is_some();
        if !ready {
            // `performance.now() >= retryAt`, a time the host keeps.
            ctx.performance_now();
            let max_seconds = js_max(1.0, js_min(300.0, ctx.num("maxSeconds", 60.0)));
            if let Some(net) = ctx.net() {
                self.asked = Some(max_seconds);
                if let Err(e) = net.audio_module(PROCESSOR) {
                    self.error = Some(e);
                }
            }
        }
        // Bars are measured on the engine's clock, the one the Metronome counts with.
        let now = ctx.total_time;
        if ctx.trig("bar") {
            self.bars = self.bars.count(now);
        }
        let bar_seconds = self.bars.length(now);
        let fired: Vec<Trigger> = TRIGGERS.iter().filter(|(_, id)| ctx.trig(id)).map(|(t, _)| *t).collect();
        let audio = ctx.input("audio").clone();
        let mut out = None;
        if !ready {
            // Still starting: the presses kept (the latest eight), not dropped.
            self.queued.extend(fired);
            let over = self.queued.len().saturating_sub(8);
            self.queued.drain(..over);
        } else if let Some(net) = ctx.net()
            && let Some(l) = self.looper.as_mut()
        {
            l.take_reports(net);
            rewire(net, &mut l.input, &audio, &l.node);
            // The worklet reports its mode back asynchronously: tracked here across presses.
            let mut mode = l.mode.clone();
            for t in self.queued.drain(..).chain(fired) {
                let action = next_action(&mode, t);
                match action {
                    Some(Action::Close) => l.close(net, bar_seconds),
                    Some(a) => l.send(net, a.cmd(), None),
                    None => {}
                }
                mode = match action {
                    Some(Action::Record) => "recording",
                    Some(Action::Close | Action::Play) => "playing",
                    Some(Action::Overdub) => "overdubbing",
                    Some(Action::Stop) => "stopped",
                    Some(Action::Clear) => "empty",
                    None => mode.as_str(),
                }
                .to_owned();
            }
            out = Some((
                audio_value(Some(l.output.clone())),
                l.mode.clone(),
                l.len / l.rate,
                if l.len != 0.0 { l.pos / l.len } else { 0.0 },
            ));
        }
        let (audio, state, length, position) = out.unwrap_or((Value::Null, "starting".into(), 0.0, 0.0));
        Ok(outputs([
            ("audio", audio),
            ("state", Value::Str(state)),
            ("length", Value::Num(length)),
            ("position", Value::Num(position)),
            ("_error", self.error.clone().map_or(Value::Null, Value::Str)),
        ]))
    }

    /// `createLooper(maxSeconds)` landing.
    fn after_frame(&mut self, net: &mut dyn Net) {
        if let Some(max_seconds) = self.asked.take_if(|_| net.audio_module(PROCESSOR) == Ok(true)) {
            self.error = None;
            self.looper = Some(Looper::new(net, max_seconds));
        }
    }

    /// The state's `dispose`: its looper let go of.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.looper.take() {
            l.dispose(net);
        }
        *self = LooperNode::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<LooperNode>("looper")];
