//! `midi-output`: src/renderer/registry/connectivity/midi-output/node.ts

use super::{Sender, UNSUPPORTED, bend, cc, io, note_off, note_on, pressure, program, unit_to_bend};
use latch_core::net::Net;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_round, to_number};
use std::collections::HashMap;

#[derive(Default)]
pub struct MidiOutput {
    /// The device it sends to; `None` before the first frame.
    device: Option<String>,
    sender: Option<Sender>,
    trig: bool,
    gate: bool,
    /// The note the gate holds down, and the channel it went out on.
    gated_note: Option<f64>,
    gated_channel: f64,
    /// What was last sent per message kind.
    last: HashMap<String, f64>,
}

/// The node's own `b7`: 0–127, rounded, `fallback` for what isn't a finite number.
fn b7(n: f64, fallback: f64) -> f64 {
    js_round(if n.is_finite() { n } else { fallback }).clamp(0.0, 127.0)
}

fn is_high(v: &Value) -> bool {
    matches!(v, Value::Bool(true)) || matches!(v, Value::Num(n) if *n > 0.0)
}

impl MidiOutput {
    /// `releaseGated`: let go of the note the gate holds, where it was played.
    fn release_gated(&mut self, net: &mut dyn Net) {
        if let (Some(note), Some(s)) = (self.gated_note, self.sender.as_mut()) {
            s.send(net, &note_off(self.gated_channel, note, 0.0), None);
        }
        self.gated_note = None;
        self.gate = false;
    }
}

impl Node for MidiOutput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let device = ctx.str("device", "");
        let floored = ctx.num("channel", 0.0).floor();
        let channel = (if floored == 0.0 { 0.0 } else { floored }).clamp(0.0, 15.0);
        let messages = ctx.str("messages", "note");
        let length = ctx.num("length", 100.0).max(1.0);
        let controller = b7(ctx.num("controller", 1.0), 0.0);
        let input = |id: &str| ctx.inputs.get(id).cloned().unwrap_or(Value::Undefined);
        let (note_in, velocity_in, trigger, gate_in) =
            (input("note"), input("velocity"), input("trigger"), input("gate"));
        let (value_in, bend_in, program_in) = (input("value"), input("bend"), input("program"));
        let Some(mut io) = io(ctx) else {
            return Ok(outputs(false, String::new(), Some(UNSUPPORTED.into())));
        };
        let supported = io.net.midi_supported();
        if let Some(s) = self.sender.as_mut() {
            s.update(io.net);
        }
        if self.device.as_deref() != Some(device.as_str()) {
            self.release_gated(io.net);
            if let Some(s) = self.sender.as_mut() {
                s.close(io.net);
            }
            self.sender = supported.then(|| Sender::new(&mut io, &device));
            self.device = Some(device);
            self.last.clear();
        }
        if self.gated_note.is_some() && (channel != self.gated_channel || messages != "note") {
            self.release_gated(io.net);
        }
        let net = &mut *io.net;
        let trig = is_high(&trigger);
        let rising = trig && !self.trig;
        self.trig = trig;
        let send = |s: &mut Option<Sender>, net: &mut dyn Net, bytes: &[u8], at: Option<f64>| {
            s.as_mut().is_some_and(|s| s.send(net, bytes, at))
        };
        let changed = |me: &mut MidiOutput, net: &mut dyn Net, key: String, value: f64, bytes: Vec<u8>| {
            if me.last.get(&key) == Some(&value) {
                return;
            }
            if send(&mut me.sender, net, &bytes, None) {
                me.last.insert(key, value);
            }
        };
        match messages.as_str() {
            "note" => {
                let note = match note_in {
                    Value::Num(n) if n.is_finite() => Some(b7(n, 0.0)),
                    _ => None,
                };
                let velocity = match velocity_in {
                    Value::Undefined | Value::Null => 0.8,
                    v => to_number(&v),
                };
                let velocity = b7(velocity * 127.0, 100.0);
                if let (true, Some(n)) = (rising, note) {
                    send(&mut self.sender, net, &note_on(channel, n, velocity), None);
                    let at = io.clock.performance_now() + length;
                    send(&mut self.sender, net, &note_off(channel, n, 0.0), Some(at));
                }
                let gate = is_high(&gate_in);
                match note {
                    Some(n) if gate && (!self.gate || Some(n) != self.gated_note) => {
                        if let Some(g) = self.gated_note {
                            send(&mut self.sender, net, &note_off(self.gated_channel, g, 0.0), None);
                        }
                        send(&mut self.sender, net, &note_on(channel, n, velocity), None);
                        self.gated_note = Some(n);
                        self.gated_channel = channel;
                    }
                    _ if !gate && self.gated_note.is_some() => self.release_gated(net),
                    _ => {}
                }
                self.gate = gate;
            }
            "cc" => {
                if !matches!(value_in, Value::Undefined) {
                    let v = b7(to_number(&value_in) * 127.0, 0.0);
                    changed(self, net, format!("cc:{channel}:{controller}"), v, cc(channel, controller, v));
                }
            }
            "bend" => {
                if !matches!(bend_in, Value::Undefined) {
                    let v = unit_to_bend(to_number(&bend_in));
                    changed(self, net, format!("bend:{channel}"), v, bend(channel, v));
                }
            }
            "program" => {
                if !matches!(program_in, Value::Undefined) {
                    let p = b7(to_number(&program_in), 0.0);
                    if rising {
                        self.last.remove(&format!("program:{channel}"));
                    }
                    changed(self, net, format!("program:{channel}"), p, program(channel, p));
                }
            }
            "pressure" => {
                if !matches!(value_in, Value::Undefined) {
                    let v = b7(to_number(&value_in) * 127.0, 0.0);
                    changed(self, net, format!("pressure:{channel}"), v, pressure(channel, v));
                }
            }
            _ => {}
        }
        let name = self.sender.as_ref().map(Sender::name).unwrap_or_default();
        let error = if !supported {
            Some(UNSUPPORTED.to_owned())
        } else {
            self.sender.as_ref().map(|s| s.error().to_owned()).filter(|e| !e.is_empty())
        };
        Ok(outputs(!name.is_empty(), name, error))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.release_gated(net);
        if let Some(s) = self.sender.as_mut() {
            s.close(net);
        }
    }
}

fn outputs(connected: bool, device: String, error: Option<String>) -> Outputs {
    let mut out = Outputs::new();
    out.insert("connected".into(), Value::Bool(connected));
    out.insert("device".into(), Value::Str(device));
    if let Some(e) = error {
        out.insert("_error".into(), Value::Str(e));
    }
    out
}
