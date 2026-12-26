//! `dmx-out`: src/renderer/registry/outputs/dmx-out/node.ts
//!
//! Lights over a USB DMX interface: one universe at the chosen rate, again and again (fixtures
//! expect a steady stream), Stop's blackout first unless that's off. The interface is chosen with
//! the node's button (a `choose` press here) and kept for the node for the session, so Stop and
//! Play reopen it without asking. A host given its port up front
//! ([`Net::serial_chosen_up_front`]) answers the chooser at the node's first frame instead. In
//! kiosk mode the interface whose USB ids were saved with the node is opened without a click.
//!
//! What the TypeScript sets going with a promise (the port opened, the port let go) is a job on
//! the port's queue here, as its `onPort` queues them, done after the executor's outputs as the
//! browser runs it after the executor returns: each port's jobs one at a time, the ports taking
//! turns a step at a time, as the microtask queue interleaves them. A frame or a flush a stuck
//! interface doesn't finish gets a second on the timer clock (total time) before it's given up,
//! looked at at the start of each frame and, on a live host, between frames. The state lives in
//! the shared [`Dmx`], as the TypeScript's module maps do, so Stop's blackout and close outlive
//! the node.

use std::collections::{HashMap, HashSet, VecDeque};

use indexmap::IndexMap;
use latch_core::net::{Net, SerialIo, SerialList, SerialPortInfo, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, to_js_string, to_number};
use latch_value::{Map, Value};

use super::dmx::{CHANNELS, Interface, address, frame_for, universe_from};

const RETRY_MS: f64 = 2000.0;
/// Kiosk mode: how often to look for the remembered interface while none is chosen.
const KIOSK_LOOK_MS: f64 = 3000.0;
/// A frame (or Stop's blackout, or a flush) that hasn't gone after this long means the interface
/// is stuck.
const WRITE_TIMEOUT_MS: f64 = 1000.0;
/// Open DMX's frame takes ~23 ms on the wire; faster, the next break would cut the last bytes.
const OPEN_DMX_MAX_RATE: f64 = 30.0;

const NO_SERIAL: &str = "This browser has no Web Serial: use Chrome or Edge, or the desktop app";
const CHOOSE: &str = "Choose the interface (Choose interface…)";
const NO_BREAK: &str = "This browser can't send a serial break, which Open DMX needs";
const STUCK: &str = "the interface stopped answering";

/// `SERIAL_OPTIONS`: what every one of these interfaces takes (a Pro widget ignores the baud rate).
fn serial_options() -> Value {
    Value::object(Map::from_iter([
        ("baudRate".to_owned(), Value::Num(250_000.0)),
        ("dataBits".to_owned(), Value::Num(8.0)),
        ("stopBits".to_owned(), Value::Num(2.0)),
        ("parity".to_owned(), Value::from("none")),
    ]))
}

/// `"0403:6001"` for USB ids (`usbOf`).
fn usb_text((vendor, product): (u16, u16)) -> String {
    format!("{vendor:04x}:{product:04x}")
}

/// `/^[0-9a-f]{4}:[0-9a-f]{4}$/`: USB ids as `usbOf` writes them.
fn is_usb_text(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 9 && b[4] == b':' && b.iter().enumerate().all(|(i, c)| i == 4 || matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

/// Whether `within`'s timer, set at `since`, has fired by `now`: the fake clock moves by whole
/// nanoseconds, so a step of 1.2 → 2.2 s is a second, not a hair under one.
fn timed_out(now: f64, since: f64) -> bool {
    ((now - since) * 1e6).round() / 1e6 >= WRITE_TIMEOUT_MS
}

/// One frame on the wire (`writeFrame`): Open DMX makes its own break first (the Pro widgets
/// make theirs).
fn write_frame(net: &mut dyn Net, port: u64, kind: Interface, universe: &[u8; CHANNELS]) -> SerialIo {
    if kind == Interface::OpenDmx {
        if !net.serial_port_has_signals(port) {
            return SerialIo::Done(Err(NO_BREAK.into()));
        }
        return net.serial_port_write_after_break(port, &frame_for(kind, universe));
    }
    net.serial_port_write(port, &frame_for(kind, universe))
}

/// One node's state (`DmxState`).
struct State {
    /// Which Play this is: an open queued before a Stop finds a new state, not its own.
    play: u64,
    /// The open port, its writer taken (`st.port` and `st.writer`, set and cleared together).
    port: Option<u64>,
    kind: Interface,
    opening: bool,
    /// A frame still going (`busy`), for its second.
    busy: Option<Writing>,
    last: f64,
    retry_at: f64,
    universe: [u8; CHANNELS],
    blackout_on_stop: bool,
    error: Option<String>,
    /// Kiosk mode: when it last looked for the remembered interface.
    looked_at: f64,
}

struct Writing {
    port: u64,
    io: Ticket,
    since: f64,
}

impl State {
    fn fresh(play: u64) -> State {
        State {
            play,
            port: None,
            kind: Interface::EnttecPro,
            opening: false,
            busy: None,
            last: f64::NEG_INFINITY,
            retry_at: 0.0,
            universe: [0; CHANNELS],
            blackout_on_stop: true,
            error: None,
            looked_at: f64::NEG_INFINITY,
        }
    }
}

/// A job on a port's queue (`onPort`).
enum Job {
    /// `shut`'s: Stop's blackout when asked, the writer flushed (aborted when either fails or
    /// takes over a second), the port closed.
    Shut { kind: Interface, step: ShutStep },
    /// `open`'s, for `node`'s state of Play `play`.
    Open { node: String, play: u64, step: OpenStep },
}

enum ShutStep {
    Blackout,
    Flush,
    /// The blackout frame (then the flush) or the flush still going.
    Waiting {
        io: Ticket,
        since: f64,
        then_flush: bool,
    },
    Close,
    Closing(Ticket),
}

enum OpenStep {
    Open,
    /// The port still opening, where the host answers later.
    Opening(Ticket),
    /// It didn't open: the ports being listed, in case it was plugged back in as a new one.
    Listing(Ticket),
}

/// Every DMX Out of an engine: the port each node chose (`chosen`, kept across Stop and Play for
/// the session), each node's state (`dmxState`), each port's jobs (`queues`).
#[derive(Default)]
pub struct Dmx {
    chosen: IndexMap<String, u64>,
    /// What the page's Choose button last chose for each node ([`Net::serial_chosen`]).
    page_chose: HashMap<String, u64>,
    /// Kiosk mode: nodes whose saved USB ids wait on the ports being listed.
    adopting: Vec<(String, String, Ticket)>,
    /// Nodes deleted since a choose last looked (`resourceAlive` false): their ports are still
    /// taken until then, as the TypeScript prunes `chosen` only when choosing.
    gone: HashSet<String>,
    nodes: IndexMap<String, State>,
    queues: IndexMap<u64, VecDeque<Job>>,
    plays: u64,
    /// The last frame's timer clock, and `performance.now()` less it: a reading the browser takes
    /// between frames (a timer's callback) is the time it ran at, on the page's clock.
    timer_now: f64,
    perf_offset: f64,
}

/// `shut(st, blackout)`: the port let go of, its job queued. Never fails.
fn shut(queues: &mut IndexMap<u64, VecDeque<Job>>, st: &mut State, blackout: bool) {
    let Some(port) = st.port.take() else { return };
    let step = if blackout { ShutStep::Blackout } else { ShutStep::Flush };
    queues.entry(port).or_default().push_back(Job::Shut { kind: st.kind, step });
}

impl Dmx {
    fn perf_at(&self, timer_now: f64) -> f64 {
        timer_now + self.perf_offset
    }

    /// Timers due (`within`'s) and what they let go on: before the frame's events reach the
    /// executor, as the browser runs a timer's callback before the next frame.
    fn pump(&mut self, net: &mut dyn Net, timer_now: f64) {
        let mut failed = Vec::new();
        for (id, st) in &mut self.nodes {
            let Some(w) = &st.busy else { continue };
            let end = match net.serial_port_settled(w.io) {
                Some(r) => r,
                None if timed_out(timer_now, w.since) => Err(STUCK.into()),
                None => continue,
            };
            let port = w.port;
            st.busy = None;
            if let Err(e) = end {
                failed.push((id.clone(), port, e));
            }
        }
        for (node, want, list) in std::mem::take(&mut self.adopting) {
            match net.serial_ports_listed(list) {
                Some(ports) => self.adopt_from(&ports, &node, &want),
                None => self.adopting.push((node, want, list)),
            }
        }
        let at = self.perf_at(timer_now);
        for (id, port, e) in failed {
            self.write_failed(&id, port, &e, at);
        }
        let mut perf = || at;
        self.settle(net, timer_now, &mut perf);
    }

    /// A frame's write failed (the executor's catch): close, and try again shortly.
    fn write_failed(&mut self, node: &str, port: u64, error: &str, at: f64) {
        let Some(st) = self.nodes.get_mut(node) else { return };
        if st.port != Some(port) {
            return;
        }
        st.error = Some(format!("The interface stopped: {error}"));
        shut(&mut self.queues, st, false);
        st.retry_at = at + RETRY_MS;
    }

    /// Run the ports' jobs as far as they go: a step of each port's first job in turn, until
    /// every one is done or waiting.
    fn settle(&mut self, net: &mut dyn Net, timer_now: f64, perf: &mut dyn FnMut() -> f64) {
        loop {
            let mut moved = false;
            let ports: Vec<u64> = self.queues.keys().copied().collect();
            for port in ports {
                moved |= self.step(net, port, timer_now, perf);
            }
            self.queues.retain(|_, q| !q.is_empty());
            if !moved {
                return;
            }
        }
    }

    /// A step of `port`'s first job: whether it moved.
    fn step(&mut self, net: &mut dyn Net, port: u64, timer_now: f64, perf: &mut dyn FnMut() -> f64) -> bool {
        let Some(job) = self.queues.get_mut(&port).and_then(VecDeque::front_mut) else { return false };
        let done = match job {
            Job::Shut { kind, step } => {
                let next = match step {
                    ShutStep::Blackout => match write_frame(net, port, *kind, &[0; CHANNELS]) {
                        SerialIo::Done(Ok(())) => ShutStep::Flush,
                        SerialIo::Done(Err(_)) => {
                            net.serial_port_abort(port);
                            ShutStep::Close
                        }
                        SerialIo::Pending(io) => ShutStep::Waiting { io, since: timer_now, then_flush: true },
                    },
                    ShutStep::Flush => match net.serial_port_flush(port) {
                        SerialIo::Done(Ok(())) => ShutStep::Close,
                        SerialIo::Done(Err(_)) => {
                            net.serial_port_abort(port);
                            ShutStep::Close
                        }
                        SerialIo::Pending(io) => ShutStep::Waiting { io, since: timer_now, then_flush: false },
                    },
                    ShutStep::Waiting { io, since, then_flush } => match net.serial_port_settled(*io) {
                        Some(Ok(())) if *then_flush => ShutStep::Flush,
                        Some(Ok(())) => ShutStep::Close,
                        Some(Err(_)) => {
                            net.serial_port_abort(port);
                            ShutStep::Close
                        }
                        None if timed_out(timer_now, *since) => {
                            net.serial_port_abort(port);
                            ShutStep::Close
                        }
                        None => return false,
                    },
                    ShutStep::Close => match net.serial_port_close(port) {
                        SerialIo::Done(_) => {
                            self.pop(port);
                            return true;
                        }
                        SerialIo::Pending(io) => ShutStep::Closing(io),
                    },
                    ShutStep::Closing(io) => {
                        if net.serial_port_settled(*io).is_none() {
                            return false;
                        }
                        self.pop(port);
                        return true;
                    }
                };
                *step = next;
                false
            }
            Job::Open { node, play, step } => {
                let (node, play) = (node.clone(), *play);
                match step {
                    OpenStep::Open => match net.serial_port_open(port, &serial_options()) {
                        SerialIo::Done(opened) => self.opened(net, port, &node, play, opened, perf),
                        SerialIo::Pending(io) => {
                            *step = OpenStep::Opening(io);
                            false
                        }
                    },
                    OpenStep::Opening(io) => match net.serial_port_settled(*io) {
                        Some(opened) => self.opened(net, port, &node, play, opened, perf),
                        None => return false,
                    },
                    OpenStep::Listing(list) => match net.serial_ports_listed(*list) {
                        Some(ports) => self.not_opened(net, port, &node, play, ports),
                        None => return false,
                    },
                }
            }
        };
        if done {
            self.pop(port);
        }
        true
    }

    /// The port opened for `node`, or didn't: whether its job is done.
    fn opened(
        &mut self,
        net: &mut dyn Net,
        port: u64,
        node: &str,
        play: u64,
        opened: Result<(), String>,
        perf: &mut dyn FnMut() -> f64,
    ) -> bool {
        let chosen = self.chosen.get(node) == Some(&port);
        let st = self.nodes.get_mut(node).filter(|st| st.play == play);
        match (opened, st) {
            (Ok(()), Some(st)) if chosen => {
                st.port = Some(port);
                st.error = None;
                st.last = f64::NEG_INFINITY;
                st.opening = false;
                true
            }
            // Stopped, or another port chosen, while it opened: let it go again.
            (Ok(()), st) => {
                if let Some(st) = st {
                    st.opening = false;
                }
                match net.serial_port_close(port) {
                    SerialIo::Done(_) => true,
                    SerialIo::Pending(io) => {
                        if let Some(job) = self.queues.get_mut(&port).and_then(VecDeque::front_mut) {
                            *job = Job::Shut { kind: Interface::EnttecPro, step: ShutStep::Closing(io) };
                        }
                        false
                    }
                }
            }
            (Err(e), st) => {
                let at = perf();
                if let Some(st) = st {
                    st.error = Some(format!("Couldn't open the interface: {e}"));
                    st.retry_at = at + RETRY_MS;
                }
                // The same interface unplugged and plugged back in may be a new port (asked
                // straight from the open's catch, before a port let go of in the same frame
                // closes).
                if !chosen || net.serial_port_usb(port).is_none() {
                    return self.not_opened(net, port, node, play, Vec::new());
                }
                match net.serial_ports() {
                    SerialList::Done(ports) => self.not_opened(net, port, node, play, ports),
                    SerialList::Pending(list) => {
                        if let Some(Job::Open { step, .. }) = self.queues.get_mut(&port).and_then(VecDeque::front_mut) {
                            *step = OpenStep::Listing(list);
                        }
                        false
                    }
                }
            }
        }
    }

    /// It didn't open, with the ports there are now: the node may try again. Done.
    fn not_opened(&mut self, net: &mut dyn Net, port: u64, node: &str, play: u64, ports: Vec<SerialPortInfo>) -> bool {
        if let Some(again) = replugged(net, port, ports)
            && self.chosen.get(node) == Some(&port)
        {
            self.chosen.insert(node.to_owned(), again);
        }
        if let Some(st) = self.nodes.get_mut(node).filter(|st| st.play == play) {
            st.opening = false;
        }
        true
    }

    fn pop(&mut self, port: u64) {
        if let Some(q) = self.queues.get_mut(&port) {
            q.pop_front();
        }
    }

    /// `adoptInKiosk`: the allowed port with the USB ids saved when it was chosen, never one
    /// another node uses or one already open, never a guess between two.
    fn adopt(&mut self, net: &mut dyn Net, node: &str, saved: &Value) {
        // Listed whatever was saved, as the TypeScript does.
        let list = net.serial_ports();
        let want = match saved {
            Value::Str(s) if is_usb_text(s) => s,
            _ => return,
        };
        match list {
            SerialList::Done(ports) => self.adopt_from(&ports, node, want),
            SerialList::Pending(list) => self.adopting.push((node.to_owned(), want.clone(), list)),
        }
    }

    fn adopt_from(&mut self, ports: &[SerialPortInfo], node: &str, want: &str) {
        let taken: HashSet<u64> = self.chosen.values().copied().collect();
        let matching: Vec<u64> = ports
            .iter()
            .filter(|p| !taken.contains(&p.port) && !p.open && p.usb.map(usb_text).as_deref() == Some(want))
            .map(|p| p.port)
            .collect();
        if let [port] = matching[..]
            && !self.chosen.contains_key(node)
        {
            self.chosen.insert(node.to_owned(), port);
        }
    }

    /// The Choose interface… button (the node's `choose` action): the USB ids to save with the
    /// node, when the port has them.
    fn choose(&mut self, net: &mut dyn Net, node: &str) -> Option<String> {
        if !net.serial_supported() {
            return None;
        }
        let gone = std::mem::take(&mut self.gone);
        self.chosen.retain(|k, _| !gone.contains(k));
        let port = net.serial_request().ok()?;
        self.chosen.insert(node.to_owned(), port);
        net.serial_port_usb(port).map(usb_text)
    }
}

/// `replugged`: the only other port of `ports` with the USB ids `port` has.
fn replugged(net: &mut dyn Net, port: u64, ports: Vec<SerialPortInfo>) -> Option<u64> {
    let usb = net.serial_port_usb(port)?;
    let same: Vec<u64> = ports.into_iter().filter(|q| q.port != port && q.usb == Some(usb)).map(|q| q.port).collect();
    if let [again] = same[..] { Some(again) } else { None }
}

impl Shared for Dmx {
    /// Stop: each node's port let go of, Stop's blackout first when asked (`dispose`); the ports
    /// chosen stay.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        for (_, mut st) in std::mem::take(&mut self.nodes) {
            let blackout = st.blackout_on_stop;
            shut(&mut self.queues, &mut st, blackout);
        }
        let at = self.perf_at(self.timer_now);
        self.settle(net, self.timer_now, &mut || at);
    }

    /// Nodes deleted: let go of as Stop does.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.nodes.keys().filter(|k| !valid(k)).cloned().collect();
        for id in gone {
            if let Some(mut st) = self.nodes.shift_remove(&id) {
                let blackout = st.blackout_on_stop;
                shut(&mut self.queues, &mut st, blackout);
            }
        }
        self.gone.extend(self.chosen.keys().filter(|k| !valid(k)).cloned());
        let at = self.perf_at(self.timer_now);
        self.settle(net, self.timer_now, &mut || at);
    }

    /// Ports that opened, closed or were listed since the frame, and writes that ended.
    fn after_frame(&mut self, net: &mut dyn Net) {
        let writing = self.nodes.values().any(|st| st.busy.is_some());
        if writing || !self.queues.is_empty() || !self.adopting.is_empty() {
            self.pump(net, self.timer_now);
        }
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.pump(net, now_ms);
    }

    fn busy(&self) -> bool {
        !self.queues.is_empty()
    }
}

#[derive(Default)]
pub struct DmxOut;

impl Node for DmxOut {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let kind = Interface::of(ctx.control("interface"));
        let blackout_on_stop = !matches!(ctx.control("blackoutOnStop"), Value::Bool(false));
        let unit = match ctx.control("range") {
            v if v.is_nullish() => false,
            v => to_js_string(v) == "1",
        };
        let universe = if matches!(ctx.input("blackout"), Value::Bool(true)) {
            [0; CHANNELS]
        } else {
            universe_from(ctx.input("channels"), address(ctx.control("address"), 1), unit)
        };
        let saved = ctx.control("usb").clone();
        // `Math.max(1, Math.min(max, Number(rate) || 40))`.
        let rate = match to_number(ctx.control("rate")) {
            n if n == 0.0 || n.is_nan() => 40.0,
            n => n,
        };
        let rate = rate.min(if kind == Interface::OpenDmx { OPEN_DMX_MAX_RATE } else { 44.0 }).max(1.0);
        let interval = 1000.0 / rate;
        let timer_now = ctx.total_time * 1000.0;
        let pressed = ctx.take_press("choose");

        let out = |st: &State| {
            outputs([
                ("connected", Value::Bool(st.port.is_some())),
                ("universe", Value::array(st.universe.iter().map(|b| Value::Num(f64::from(*b))).collect())),
                (
                    "error",
                    if st.port.is_some() { Value::Null } else { st.error.clone().map_or(Value::Null, Value::from) },
                ),
            ])
        };
        let (dmx, net, mut clock) = ctx.shared_net::<Dmx>();
        // Read every frame, Web Serial or not.
        let now = clock.as_mut().map_or(timer_now, |c| c.performance_now());
        let (Some(net), Some(clock)) = (net, clock) else {
            let mut st = State::fresh(0);
            st.universe = universe;
            st.error = Some(NO_SERIAL.into());
            return Ok(out(&st));
        };
        dmx.timer_now = timer_now;
        dmx.perf_offset = now - timer_now;
        dmx.gone.remove(&node);
        dmx.pump(net, timer_now);
        // The page's Choose button, which saves the USB ids itself.
        if let Some(port) = net.serial_chosen(&node)
            && dmx.page_chose.insert(node.clone(), port) != Some(port)
        {
            dmx.chosen.insert(node.clone(), port);
        }

        let save = if pressed || (net.serial_chosen_up_front() && !dmx.chosen.contains_key(&node)) {
            dmx.choose(net, &node)
        } else {
            None
        };

        if !dmx.nodes.contains_key(&node) {
            dmx.plays += 1;
            dmx.nodes.insert(node.clone(), State::fresh(dmx.plays));
        }
        let port = dmx.chosen.get(&node).copied();
        let Dmx { nodes, queues, .. } = &mut *dmx;
        let st = nodes.get_mut(&node).expect("made above");
        st.kind = kind;
        st.blackout_on_stop = blackout_on_stop;
        st.universe = universe;
        if st.port.is_some() && st.port != port {
            shut(queues, st, false); // another interface chosen
        }

        let mut adopt = false;
        let mut open = None;
        if !net.serial_supported() {
            st.error = Some(NO_SERIAL.into());
        } else if let Some(port) = port {
            if st.port.is_none() && !st.opening && now >= st.retry_at {
                st.opening = true;
                open = Some(port);
            }
        } else {
            st.error = Some(CHOOSE.into());
            if net.kiosk() && now - st.looked_at >= KIOSK_LOOK_MS {
                st.looked_at = now;
                adopt = true;
            }
        }
        if let Some(port) = open {
            let play = st.play;
            queues.entry(port).or_default().push_back(Job::Open { node: node.clone(), play, step: OpenStep::Open });
        }

        let mut wrote = None;
        if let Some(p) = st.port
            && st.busy.is_none()
            && now - st.last >= interval
        {
            // The schedule moves on by the interval, not to now: frames at 60 Hz ticks then
            // average the rate asked for.
            st.last = if st.last == f64::NEG_INFINITY { now } else { js_max(st.last + interval, now - interval) };
            wrote = Some((p, write_frame(net, p, st.kind, &st.universe)));
        }
        let result = out(st);

        if adopt {
            dmx.adopt(net, &node, &saved);
        }
        match wrote {
            Some((p, SerialIo::Done(Err(e)))) => {
                let at = clock.performance_now();
                dmx.write_failed(&node, p, &e, at);
            }
            Some((port, SerialIo::Pending(io))) => {
                if let Some(st) = dmx.nodes.get_mut(&node) {
                    st.busy = Some(Writing { port, io, since: timer_now });
                }
            }
            _ => {}
        }
        dmx.settle(net, timer_now, &mut || clock.performance_now());
        if let Some(usb) = save {
            ctx.write_data(&node, Map::from_iter([("usb".to_owned(), Value::from(usb))]));
        }
        Ok(result)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<DmxOut>("dmx-out")];
