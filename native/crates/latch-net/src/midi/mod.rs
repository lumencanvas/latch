//! Web MIDI: services/midi/midi.ts. One access for the page, ports chosen by name, messages parsed
//! into plain objects (and back), and the MIDI nodes.
//!
//! In the browser a listener's handlers run as messages arrive and a sender's port follows each
//! `statechange`. Here each [`Listener`] and [`Sender`] subscribes to the host's MIDI
//! ([`latch_core::net::Net::midi_subscribe`]) and plays what happened at the start of its node's
//! frame, before the node reads anything: what the browser's handlers had done by then.

pub mod clock;
pub mod file_player;
pub mod file_recorder;
pub mod input;
pub mod midi_clock;
pub mod output;
pub mod song;

use indexmap::IndexMap;
use latch_core::net::{MidiEvent, MidiPort, Net, Ticket};
use latch_core::shared::Shared;
use latch_core::{Clock, Ctx};
use latch_value::number::js_round;
use latch_value::{Map, Value};
use std::sync::Arc;

pub use latch_core::registry::Ported;

/// What a node says when the page has no Web MIDI.
pub const UNSUPPORTED: &str =
    "Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app";
/// After a refusal, ask again at most this often (ms).
const RETRY_MS: f64 = 5000.0;

/// `MidiMessage`.
#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    NoteOn {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    NoteOff {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    Cc {
        channel: u8,
        controller: u8,
        value: u8,
    },
    Program {
        channel: u8,
        program: u8,
    },
    Pressure {
        channel: u8,
        value: u8,
    },
    PolyPressure {
        channel: u8,
        note: u8,
        value: u8,
    },
    /// 0–16383 (8192 = centre).
    Bend {
        channel: u8,
        value: u16,
    },
    Clock,
    Start,
    Continue,
    Stop,
    SongPosition {
        beats: u16,
    },
    Other {
        bytes: Vec<u8>,
    },
}

impl Message {
    pub fn channel(&self) -> Option<u8> {
        match *self {
            Message::NoteOn { channel, .. }
            | Message::NoteOff { channel, .. }
            | Message::Cc { channel, .. }
            | Message::Program { channel, .. }
            | Message::Pressure { channel, .. }
            | Message::PolyPressure { channel, .. }
            | Message::Bend { channel, .. } => Some(channel),
            _ => None,
        }
    }

    /// The object the TypeScript builds (`{ type, channel, … }`, keys in its order).
    pub fn to_value(&self) -> Value {
        let n = |x: u8| Value::Num(f64::from(x));
        let pairs: Vec<(&str, Value)> = match self {
            Message::NoteOn { channel, note, velocity } => {
                vec![
                    ("type", "noteon".into()),
                    ("channel", n(*channel)),
                    ("note", n(*note)),
                    ("velocity", n(*velocity)),
                ]
            }
            Message::NoteOff { channel, note, velocity } => {
                vec![
                    ("type", "noteoff".into()),
                    ("channel", n(*channel)),
                    ("note", n(*note)),
                    ("velocity", n(*velocity)),
                ]
            }
            Message::Cc { channel, controller, value } => {
                vec![
                    ("type", "cc".into()),
                    ("channel", n(*channel)),
                    ("controller", n(*controller)),
                    ("value", n(*value)),
                ]
            }
            Message::Program { channel, program } => {
                vec![("type", "program".into()), ("channel", n(*channel)), ("program", n(*program))]
            }
            Message::Pressure { channel, value } => {
                vec![("type", "pressure".into()), ("channel", n(*channel)), ("value", n(*value))]
            }
            Message::PolyPressure { channel, note, value } => {
                vec![
                    ("type", "polypressure".into()),
                    ("channel", n(*channel)),
                    ("note", n(*note)),
                    ("value", n(*value)),
                ]
            }
            Message::Bend { channel, value } => {
                vec![("type", "bend".into()), ("channel", n(*channel)), ("value", Value::Num(f64::from(*value)))]
            }
            Message::Clock => vec![("type", "clock".into())],
            Message::Start => vec![("type", "start".into())],
            Message::Continue => vec![("type", "continue".into())],
            Message::Stop => vec![("type", "stop".into())],
            Message::SongPosition { beats } => {
                vec![("type", "songposition".into()), ("beats", Value::Num(f64::from(*beats)))]
            }
            Message::Other { bytes } => {
                vec![("type", "other".into()), ("bytes", Value::array(bytes.iter().map(|b| n(*b)).collect()))]
            }
        };
        let mut m = Map::new();
        for (k, v) in pairs {
            m.insert(k.to_owned(), v);
        }
        Value::Object(Arc::new(m))
    }
}

/// `parseMidi`: one whole message, as Web MIDI delivers them.
pub fn parse(data: &[u8]) -> Option<Message> {
    let &status = data.first()?;
    let at = |i: usize| data.get(i).copied().unwrap_or(0);
    if status >= 0xf0 {
        return Some(match status {
            0xf8 => Message::Clock,
            0xfa => Message::Start,
            0xfb => Message::Continue,
            0xfc => Message::Stop,
            0xf2 => Message::SongPosition { beats: (u16::from(at(2)) << 7) | u16::from(at(1)) },
            _ => Message::Other { bytes: data.to_vec() },
        });
    }
    let channel = status & 0x0f;
    let (d1, d2) = (at(1), at(2));
    Some(match status & 0xf0 {
        0x90 if d2 > 0 => Message::NoteOn { channel, note: d1, velocity: d2 },
        0x90 => Message::NoteOff { channel, note: d1, velocity: 0 },
        0x80 => Message::NoteOff { channel, note: d1, velocity: d2 },
        0xb0 => Message::Cc { channel, controller: d1, value: d2 },
        0xc0 => Message::Program { channel, program: d1 },
        0xd0 => Message::Pressure { channel, value: d1 },
        0xa0 => Message::PolyPressure { channel, note: d1, value: d2 },
        0xe0 => Message::Bend { channel, value: (u16::from(d2) << 7) | u16::from(d1) },
        _ => Message::Other { bytes: data.to_vec() },
    })
}

/// `Number(n) || 0`.
fn or_zero(n: f64) -> f64 {
    if n.is_nan() { 0.0 } else { n }
}

/// `b7` in midi.ts: 0–127, rounded.
pub fn b7(n: f64) -> u8 {
    js_round(or_zero(n)).clamp(0.0, 127.0) as u8
}

/// `ch4`: 0–15, floored.
pub fn ch4(n: f64) -> u8 {
    or_zero(n).floor().clamp(0.0, 15.0) as u8
}

/// `encodeMidi` for the messages the nodes build, from the numbers they hold (clamped as there).
pub fn note_on(channel: f64, note: f64, velocity: f64) -> Vec<u8> {
    vec![0x90 | ch4(channel), b7(note), b7(velocity)]
}
pub fn note_off(channel: f64, note: f64, velocity: f64) -> Vec<u8> {
    vec![0x80 | ch4(channel), b7(note), b7(velocity)]
}
pub fn cc(channel: f64, controller: f64, value: f64) -> Vec<u8> {
    vec![0xb0 | ch4(channel), b7(controller), b7(value)]
}
pub fn program(channel: f64, program: f64) -> Vec<u8> {
    vec![0xc0 | ch4(channel), b7(program)]
}
pub fn pressure(channel: f64, value: f64) -> Vec<u8> {
    vec![0xd0 | ch4(channel), b7(value)]
}
pub fn bend(channel: f64, value: f64) -> Vec<u8> {
    let v = js_round(or_zero(value)).clamp(0.0, 16383.0) as u16;
    vec![0xe0 | ch4(channel), (v & 0x7f) as u8, (v >> 7) as u8]
}

/// `bendToUnit`: −1…1 from a 14-bit bend; the top step reaches exactly 1.
pub fn bend_to_unit(v: f64) -> f64 {
    if v >= 8192.0 { (v - 8192.0) / 8191.0 } else { (v - 8192.0) / 8192.0 }
}

/// `unitToBend`.
pub fn unit_to_bend(u: f64) -> f64 {
    let x = or_zero(u).clamp(-1.0, 1.0);
    js_round(if x >= 0.0 { 8192.0 + x * 8191.0 } else { 8192.0 + x * 8192.0 })
}

/// What a refusal says (`getMidiAccess`'s rejection).
fn refused(name: &str, message: &str) -> String {
    if name == "SecurityError" || name == "NotAllowedError" {
        "MIDI access was not allowed: allow MIDI for this site in the browser settings".into()
    } else {
        format!("MIDI isn't available: {message}")
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
enum AccessState {
    /// None asked for, or the last was refused.
    #[default]
    None,
    Pending,
    Granted,
}

/// The page's `MIDIAccess` (midi.ts's module state): asked for once, refusals remembered.
pub struct Access {
    state: AccessState,
    failed_at: f64,
    /// Its own subscription, for hearing how a request ended.
    sub: Option<Ticket>,
}

impl Default for Access {
    fn default() -> Self {
        Access { state: AccessState::None, failed_at: f64::NEG_INFINITY, sub: None }
    }
}

impl Shared for Access {}

/// How a listener's or sender's `getMidiAccess().then(…)` stands.
#[derive(Debug, Clone, PartialEq)]
enum Wait {
    /// The request is out: [`MidiEvent::Ready`] or [`MidiEvent::Refused`] decides.
    Request,
    /// Access was there already: its handler runs before the next frame.
    Due,
    /// Rejected at once (asked again too soon): the error shows from the next frame.
    Rejected(String),
    /// Its handler ran: live, or failed with its error set.
    Done,
}

impl Access {
    /// Hear how a request ended, at the start of a MIDI node's frame.
    fn pump(&mut self, net: &mut dyn Net, clock: &mut dyn Clock) {
        let Some(sub) = self.sub else { return };
        for e in net.midi_events(sub) {
            match e {
                MidiEvent::Ready => self.state = AccessState::Granted,
                MidiEvent::Refused { .. } => {
                    self.state = AccessState::None;
                    self.failed_at = net.perf_between_frames().unwrap_or_else(|| clock.performance_now());
                }
                _ => {}
            }
        }
    }

    /// `getMidiAccess()`, for a new listener or sender.
    fn get(&mut self, net: &mut dyn Net, clock: &mut dyn Clock) -> Wait {
        match self.state {
            AccessState::Granted => return Wait::Due,
            AccessState::Pending => return Wait::Request,
            AccessState::None => {}
        }
        if !net.midi_supported() {
            return Wait::Rejected(UNSUPPORTED.into());
        }
        if clock.performance_now() - self.failed_at < RETRY_MS {
            return Wait::Rejected("MIDI access was refused".into());
        }
        // Listening first, so the answer can't come before it does.
        if self.sub.is_none() {
            self.sub = Some(net.midi_subscribe(None).0);
        }
        net.midi_request();
        self.state = AccessState::Pending;
        Wait::Request
    }
}

/// The page's ports as a listener or sender has seen them: inputs and outputs by id, each in the
/// order first plugged in (a JavaScript `Map`, where setting a key again keeps its place).
#[derive(Debug, Default)]
struct Ports {
    inputs: IndexMap<String, MidiPort>,
    outputs: IndexMap<String, MidiPort>,
}

impl Ports {
    fn from(list: Vec<MidiPort>) -> Ports {
        let mut p = Ports::default();
        for port in list {
            p.plug(port);
        }
        p
    }
    fn plug(&mut self, port: MidiPort) {
        let map = if port.input { &mut self.inputs } else { &mut self.outputs };
        map.insert(port.id.clone(), port);
    }
    /// The port unplugged: whichever of the two maps holds `id` (inputs first, as the fake looks).
    fn unplug(&mut self, id: &str) {
        if let Some(p) = self.inputs.get_mut(id).or_else(|| self.outputs.get_mut(id)) {
            p.connected = false;
        }
    }
    /// The `MIDIPort` with this serial, as it is now: a replaced one was unplugged first.
    fn state(&self, serial: u64) -> Option<&MidiPort> {
        self.inputs.values().chain(self.outputs.values()).find(|p| p.serial == serial)
    }
}

/// `matches(port, device)`.
fn matches(port: &MidiPort, device: &str) -> bool {
    port.connected && (device.is_empty() || port.name == device)
}

/// A node's way to its host and the page's MIDI access, at the start of its frame.
pub struct Io<'a> {
    pub net: &'a mut dyn Net,
    pub clock: &'a mut dyn Clock,
    access: &'a mut Access,
}

/// The MIDI of `ctx`'s host, with the page's access brought up to date. `None` outside a runner.
pub fn io<'c>(ctx: &'c mut Ctx<'_>) -> Option<Io<'c>> {
    let (access, net, clock) = ctx.shared_net::<Access>();
    let (net, clock) = (net?, clock?);
    access.pump(net, clock);
    Some(Io { net, clock, access })
}

/// `listenMidi(device, onMessage)`: messages from the input named `device` ('' = every input).
pub struct Listener {
    sub: Ticket,
    device: String,
    ports: Ports,
    /// Serials of the inputs it listens to, in the order it attached (a `Set`).
    attached: Vec<u64>,
    wait: Wait,
    live: bool,
    error: String,
}

impl Listener {
    pub fn new(io: &mut Io<'_>, device: &str) -> Listener {
        let wait = io.access.get(io.net, io.clock);
        let (sub, ports) = io.net.midi_subscribe(Some(device));
        Listener {
            sub,
            device: device.into(),
            ports: Ports::from(ports),
            attached: Vec::new(),
            wait,
            live: false,
            error: String::new(),
        }
    }

    fn sync(&mut self) {
        if !self.live {
            return;
        }
        for port in self.ports.inputs.values() {
            let want = matches(port, &self.device);
            let has = self.attached.contains(&port.serial);
            if want && !has {
                self.attached.push(port.serial);
            } else if !want && has {
                self.attached.retain(|s| *s != port.serial);
            }
        }
        let ports = &self.ports;
        self.attached.retain(|s| ports.state(*s).is_some_and(|p| p.connected));
    }

    fn settle(&mut self, e: Option<&MidiEvent>) {
        match (&self.wait, e) {
            (Wait::Due, _) | (Wait::Request, Some(MidiEvent::Ready)) => {
                self.wait = Wait::Done;
                self.live = true;
                self.sync();
            }
            (Wait::Rejected(msg), _) => {
                self.error = msg.clone();
                self.wait = Wait::Done;
            }
            (Wait::Request, Some(MidiEvent::Refused { name, message })) => {
                self.error = refused(name, message);
                self.wait = Wait::Done;
            }
            _ => {}
        }
    }

    /// What arrived since the node's last frame, in order: each message, its `timeStamp` and its
    /// port's name.
    pub fn take(&mut self, net: &mut dyn Net) -> Vec<(Message, f64, String)> {
        self.settle(None);
        let mut out = Vec::new();
        for e in net.midi_events(self.sub) {
            match &e {
                MidiEvent::Ready | MidiEvent::Refused { .. } => self.settle(Some(&e)),
                MidiEvent::Plug(p) => {
                    self.ports.plug(p.clone());
                    self.sync();
                }
                MidiEvent::Unplug(id) => {
                    self.ports.unplug(id);
                    self.sync();
                }
                MidiEvent::Message { id, bytes, time_stamp } => {
                    let Some(port) = self.ports.inputs.get(id) else { continue };
                    if self.attached.contains(&port.serial)
                        && let Some(m) = parse(bytes)
                    {
                        out.push((m, *time_stamp, port.name.clone()));
                    }
                }
            }
        }
        out
    }

    /// Inputs it receives from now.
    pub fn ports(&self) -> usize {
        self.attached.len()
    }

    pub fn error(&self) -> &str {
        &self.error
    }

    pub fn close(&mut self, net: &mut dyn Net) {
        net.midi_unsubscribe(self.sub);
        self.attached.clear();
        self.live = false;
    }
}

/// `midiSender(device)`: the output named `device` ('' = the first), followed as it comes and goes.
pub struct Sender {
    sub: Ticket,
    device: String,
    ports: Ports,
    /// The `MIDIOutput` it sends to: its serial.
    port: Option<u64>,
    wait: Wait,
    live: bool,
    error: String,
}

impl Sender {
    pub fn new(io: &mut Io<'_>, device: &str) -> Sender {
        let wait = io.access.get(io.net, io.clock);
        let (sub, ports) = io.net.midi_subscribe(None);
        Sender {
            sub,
            device: device.into(),
            ports: Ports::from(ports),
            port: None,
            wait,
            live: false,
            error: String::new(),
        }
    }

    fn current(&self) -> Option<&MidiPort> {
        self.port.and_then(|s| self.ports.state(s))
    }

    fn pick(&mut self) {
        if !self.live {
            return;
        }
        if self.current().is_some_and(|p| matches(p, &self.device)) {
            return;
        }
        self.port = self.ports.outputs.values().find(|p| matches(p, &self.device)).map(|p| p.serial);
    }

    /// Play what happened since the node's last frame (statechanges, the access request ending).
    pub fn update(&mut self, net: &mut dyn Net) {
        let settle = |s: &mut Sender, e: Option<&MidiEvent>| match (&s.wait, e) {
            (Wait::Due, _) | (Wait::Request, Some(MidiEvent::Ready)) => {
                s.wait = Wait::Done;
                s.live = true;
                s.pick();
            }
            (Wait::Rejected(msg), _) => {
                s.error = msg.clone();
                s.wait = Wait::Done;
            }
            (Wait::Request, Some(MidiEvent::Refused { name, message })) => {
                s.error = refused(name, message);
                s.wait = Wait::Done;
            }
            _ => {}
        };
        settle(self, None);
        for e in net.midi_events(self.sub) {
            match &e {
                MidiEvent::Ready | MidiEvent::Refused { .. } => settle(self, Some(&e)),
                MidiEvent::Plug(p) => {
                    self.ports.plug(p.clone());
                    self.pick();
                }
                MidiEvent::Unplug(id) => {
                    self.ports.unplug(id);
                    self.pick();
                }
                MidiEvent::Message { .. } => {}
            }
        }
    }

    /// The port it sends to ('' while there is none).
    pub fn name(&self) -> String {
        self.current().map(|p| p.name.clone()).unwrap_or_default()
    }

    pub fn error(&self) -> &str {
        &self.error
    }

    /// Send now, or at `at` (`performance.now()` time). False when there is no port.
    pub fn send(&mut self, net: &mut dyn Net, bytes: &[u8], at: Option<f64>) -> bool {
        let Some(port) = self.current().cloned() else { return false };
        if !port.connected {
            // Unplugged since: the browser's send throws; pick again.
            self.port = None;
            self.pick();
            return false;
        }
        net.midi_send(&port.id, bytes, at);
        true
    }

    /// Drop what is queued but not sent, where the port can.
    pub fn clear(&mut self, net: &mut dyn Net) -> bool {
        match self.current().cloned() {
            Some(p) => net.midi_clear(&p.id),
            None => false,
        }
    }

    pub fn close(&mut self, net: &mut dyn Net) {
        net.midi_unsubscribe(self.sub);
        self.port = None;
        self.live = false;
    }
}

/// The MIDI nodes, file by file.
pub const NODES: &[&[Ported]] =
    &[file_player::NODES, file_recorder::NODES, input::NODES, midi_clock::NODES, output::NODES];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_parse_as_the_typescript_does() {
        assert_eq!(parse(&[0x93, 60, 0]), Some(Message::NoteOff { channel: 3, note: 60, velocity: 0 }));
        assert_eq!(parse(&[0xe1, 0x7f, 0x7f]), Some(Message::Bend { channel: 1, value: 16383 }));
        assert_eq!(parse(&[0xf2, 1]), Some(Message::SongPosition { beats: 1 }));
        assert_eq!(parse(&[0xf0, 1, 0xf7]), Some(Message::Other { bytes: vec![0xf0, 1, 0xf7] }));
        assert_eq!(parse(&[]), None);
        assert_eq!(bend_to_unit(16383.0), 1.0);
        assert_eq!(unit_to_bend(-1.0), 0.0);
        assert_eq!(bend(0.0, 99999.0), vec![0xe0, 0x7f, 0x7f]);
        assert_eq!(note_on(20.0, -3.0, 127.6), vec![0x9f, 0, 127]);
    }
}
