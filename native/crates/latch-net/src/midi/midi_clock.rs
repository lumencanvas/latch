//! `midi-clock`: src/renderer/registry/connectivity/midi-clock/node.ts
//!
//! The browser's node holds the engine awake while it sends, so a hidden window keeps the clock
//! going; a native run never sleeps, so there is nothing to hold.

use super::clock::{ClockFollower, ClockSender, PPQN, Timed, js_max, js_min};
use super::{Listener, Sender, UNSUPPORTED, io};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

#[derive(Default)]
pub struct MidiClock {
    mode: String,
    device: Option<String>,
    out: Option<Sender>,
    listener: Option<Listener>,
    sender: ClockSender,
    follower: ClockFollower,
    auto_started: bool,
    start_high: bool,
    stop_high: bool,
    beats: f64,
    seen_beat: f64,
    seen_starts: u64,
    seen_stops: u64,
    /// The last frame's `performance.now()`, for a Stop sent on dispose.
    now: f64,
}

fn is_high(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true))) || matches!(v, Some(Value::Num(n)) if *n > 0.0)
}

fn send(out: &mut Option<Sender>, net: &mut dyn Net, msgs: Vec<Timed>) {
    if let Some(o) = out.as_mut() {
        for (bytes, at) in msgs {
            o.send(net, &bytes, at);
        }
    }
}

impl MidiClock {
    /// `stopSending`: it reads the clock again (`performance.now()`), after clearing.
    fn stop_sending(&mut self, net: &mut dyn Net, clock: Option<&mut dyn latch_core::Clock>) {
        if !self.sender.running {
            return;
        }
        if self.out.as_mut().is_some_and(|o| o.clear(net)) {
            self.sender.cleared();
        }
        let now = clock.map_or(self.now, |c| c.performance_now());
        let msgs = self.sender.stop(now);
        send(&mut self.out, net, msgs);
    }
}

impl Node for MidiClock {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mode = if ctx.str("mode", "follow") == "send" { "send" } else { "follow" };
        let device = ctx.str(if mode == "send" { "outDevice" } else { "inDevice" }, "");
        let bpm_in = ctx.num("bpm", 120.0);
        let auto_start_on = ctx.bool("autoStart", true);
        let start_in = is_high(ctx.inputs.get("start"));
        let stop_in = is_high(ctx.inputs.get("stop"));
        let mut io = io(ctx);
        let supported = io.as_ref().is_some_and(|io| io.net.midi_supported());
        let now = io.as_mut().map_or(0.0, |io| io.clock.performance_now());
        self.now = now;
        // What the browser's handlers did since the last frame.
        if let Some(io) = io.as_mut() {
            if let Some(l) = self.listener.as_mut() {
                for (m, at, _) in l.take(io.net) {
                    self.follower.receive(&m, at);
                }
            }
            if let Some(o) = self.out.as_mut() {
                o.update(io.net);
            }
        }
        if mode != self.mode || self.device.as_deref() != Some(device.as_str()) {
            if let Some(io) = io.as_mut() {
                self.stop_sending(io.net, Some(&mut *io.clock));
                if let Some(o) = self.out.as_mut() {
                    o.close(io.net);
                }
                if let Some(l) = self.listener.as_mut() {
                    l.close(io.net);
                }
            }
            self.out = None;
            self.listener = None;
            self.follower = ClockFollower::default();
            self.auto_started = false;
            self.beats = 0.0;
            self.seen_beat = 0.0;
            self.seen_starts = 0;
            self.seen_stops = 0;
            if let (true, Some(io)) = (supported, io.as_mut()) {
                if mode == "send" {
                    self.out = Some(Sender::new(io, &device));
                } else {
                    self.listener = Some(Listener::new(io, &device));
                }
            }
            self.mode = mode.into();
            self.device = Some(device);
        }

        let (mut beat, mut started, mut stopped) = (false, false, false);
        let (bpm, playing, beat_num);
        let mut phase = 0.0;
        if mode == "send" {
            self.sender.bpm = js_max(20.0, js_min(300.0, bpm_in));
            let has_port = self.out.as_ref().is_some_and(|o| !o.name().is_empty());
            let auto_start = !self.auto_started && auto_start_on && has_port;
            if let Some(io) = io.as_mut() {
                let net = &mut *io.net;
                if (start_in && !self.start_high) || auto_start {
                    let cleared = self.out.as_mut().is_some_and(|o| o.clear(net));
                    let msgs = self.sender.start(now, cleared);
                    send(&mut self.out, net, msgs);
                    self.auto_started = true;
                    self.beats = 0.0;
                    started = true;
                }
                if stop_in && !self.stop_high && self.sender.running {
                    self.stop_sending(net, Some(&mut *io.clock));
                    stopped = true;
                }
                let msgs = self.sender.schedule(now);
                send(&mut self.out, net, msgs);
            }
            if has_port || !auto_start_on {
                self.auto_started = true;
            }
            self.start_high = start_in;
            self.stop_high = stop_in;
            let reached = self.sender.beats_reached(now);
            if reached > 0.0 {
                beat = true;
                self.beats += reached;
            }
            bpm = self.sender.bpm;
            playing = self.sender.running;
            beat_num = (self.beats - 1.0).max(0.0);
        } else {
            let f = &self.follower;
            if f.starts > self.seen_starts {
                started = true;
                self.seen_starts = f.starts;
            }
            if f.stops > self.seen_stops {
                stopped = true;
                self.seen_stops = f.stops;
            }
            let whole = (f.ticks / PPQN).floor();
            if f.playing && (whole != self.seen_beat || started) {
                beat = true;
            }
            self.seen_beat = whole;
            bpm = f.bpm;
            playing = f.playing;
            beat_num = whole;
            phase = (f.ticks % PPQN) / PPQN;
        }

        let trig = |b: bool| Value::Num(if b { 1.0 } else { 0.0 });
        let mut out = Outputs::new();
        out.insert("bpm".into(), Value::Num(bpm));
        out.insert("playing".into(), Value::Bool(playing));
        out.insert("beat".into(), trig(beat));
        out.insert("beatNum".into(), Value::Num(beat_num));
        out.insert("phase".into(), Value::Num(phase));
        out.insert("started".into(), trig(started));
        out.insert("stopped".into(), trig(stopped));
        let error = if !supported {
            UNSUPPORTED.to_owned()
        } else {
            let o = self.out.as_ref().map(|o| o.error().to_owned()).unwrap_or_default();
            if o.is_empty() { self.listener.as_ref().map(|l| l.error().to_owned()).unwrap_or_default() } else { o }
        };
        if !error.is_empty() {
            out.insert("_error".into(), Value::Str(error));
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        // Tell the devices following us that the clock stopped.
        self.stop_sending(net, None);
        if let Some(o) = self.out.as_mut() {
            o.close(net);
        }
        if let Some(l) = self.listener.as_mut() {
            l.close(net);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MidiClock>("midi-clock")];
