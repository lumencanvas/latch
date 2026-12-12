//! `midi-input`: src/renderer/registry/connectivity/midi-input/node.ts

use super::{Listener, Message, UNSUPPORTED, bend_to_unit, io};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::js_round;
use std::collections::BTreeMap;

#[derive(Default)]
pub struct MidiInput {
    /// The device it listens to; `None` while off (and before the first frame).
    device: Option<String>,
    listener: Option<Listener>,
    /// Read as messages arrive: last frame's Channel.
    channel: f64,
    note: Option<u8>,
    velocity: f64,
    /// Held notes and their velocities (the output lists them lowest first).
    held: BTreeMap<u8, u8>,
    hits: u64,
    hits_sent: u64,
    cc: Option<u8>,
    cc_value: f64,
    bend: f64,
    program: Option<u8>,
    pressure: f64,
    last_channel: Option<u8>,
    message: Option<Value>,
}

impl MidiInput {
    /// `receive(st, m)`.
    fn receive(&mut self, m: &Message) {
        if let Some(ch) = m.channel() {
            if self.channel >= 0.0 && f64::from(ch) != self.channel {
                return;
            }
            self.last_channel = Some(ch);
        }
        self.message = Some(m.to_value());
        match *m {
            Message::NoteOn { note, velocity, .. } => {
                self.note = Some(note);
                self.velocity = f64::from(velocity) / 127.0;
                self.held.insert(note, velocity);
                self.hits += 1;
            }
            Message::NoteOff { note, .. } => {
                self.held.remove(&note);
                if Some(note) == self.note {
                    self.velocity = 0.0;
                }
            }
            Message::Cc { controller, value, .. } => {
                self.cc = Some(controller);
                self.cc_value = f64::from(value) / 127.0;
            }
            Message::Bend { value, .. } => self.bend = bend_to_unit(f64::from(value)),
            Message::Program { program, .. } => self.program = Some(program),
            Message::Pressure { value, .. } => self.pressure = f64::from(value) / 127.0,
            _ => {}
        }
    }
}

fn opt(v: Option<u8>) -> Value {
    v.map_or(Value::Null, |n| Value::Num(f64::from(n)))
}

impl Node for MidiInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let channel = js_round(ctx.num("channel", -1.0));
        let enabled = ctx.bool("enabled", true);
        let device = enabled.then(|| ctx.str("device", ""));
        let mut io = io(ctx);
        // What the listener heard since the last frame, as its handler took it then.
        if let (Some(l), Some(io)) = (self.listener.as_mut(), io.as_mut()) {
            for (m, _, _) in l.take(io.net) {
                self.receive(&m);
            }
        }
        let supported = io.as_ref().is_some_and(|io| io.net.midi_supported());
        self.channel = channel;
        if device != self.device {
            if let (Some(l), Some(io)) = (self.listener.as_mut(), io.as_mut()) {
                l.close(io.net);
            }
            self.listener = match (&device, io.as_mut()) {
                (Some(d), Some(io)) if supported => Some(Listener::new(io, d)),
                _ => None,
            };
            self.device = device;
            self.held.clear();
        }
        let hit = self.hits > self.hits_sent;
        self.hits_sent = self.hits;
        let mut out = Outputs::new();
        let mut set = |k: &str, v: Value| {
            out.insert(k.into(), v);
        };
        set("note", opt(self.note));
        set("velocity", Value::Num(self.velocity));
        set("noteOn", Value::Bool(!self.held.is_empty()));
        set("hit", Value::Num(if hit { 1.0 } else { 0.0 }));
        set("cc", opt(self.cc));
        set("ccValue", Value::Num(self.cc_value));
        set("bend", Value::Num(self.bend));
        set("program", opt(self.program));
        set("pressure", Value::Num(self.pressure));
        set("held", Value::array(self.held.keys().map(|n| Value::Num(f64::from(*n))).collect()));
        set("channel", opt(self.last_channel));
        set("message", self.message.clone().unwrap_or(Value::Null));
        set("connected", Value::Bool(self.listener.as_ref().is_some_and(|l| l.ports() > 0)));
        if enabled && !supported {
            set("_error", Value::from(UNSUPPORTED));
        } else if let Some(e) = self.listener.as_ref().map(Listener::error).filter(|e| !e.is_empty()) {
            set("_error", Value::from(e));
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.listener.as_mut() {
            l.close(net);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MidiInput>("midi-input")];
