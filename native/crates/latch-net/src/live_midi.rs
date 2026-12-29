//! The live host's MIDI, on `midir` (CoreMIDI, ALSA, WinMM): what [`crate::live::LiveNet`]
//! answers for the `midi_*` calls of [`latch_core::net::Net`].
//!
//! - **Access** is granted when the system's MIDI opens; until a node asks, nothing is opened.
//! - **Ports** are looked at again every half second (and when access is granted): a new one is
//!   plugged in, a gone one unplugged, as a browser's `statechange`. Every input is opened, and
//!   its messages go to every subscriber; the nodes' listeners pick theirs, as in `midi.ts`.
//! - **Sends** go through one thread that holds the outputs, so a send `at` a later time (a note's
//!   end) waits there, not in the frame. `at` is on the engine's frame clock ([`LiveMidi::frame`]).

use latch_core::net::{MidiEvent, MidiPort, Ticket};
use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use std::collections::{BTreeMap, HashMap};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const CLIENT: &str = "LATCH";
const SCAN_EVERY: Duration = Duration::from_millis(500);

/// The frame clock: `performance.now()` at the frame, and when that was.
#[derive(Clone, Copy)]
struct FrameClock {
    ms: f64,
    at: Instant,
}

impl FrameClock {
    fn now_ms(&self) -> f64 {
        self.ms + self.at.elapsed().as_secs_f64() * 1000.0
    }
    fn instant(&self, ms: f64) -> Instant {
        let ahead = ms - self.ms;
        if ahead > 0.0 { self.at + Duration::from_secs_f64(ahead / 1000.0) } else { self.at }
    }
}

enum Out {
    Send { id: String, bytes: Vec<u8>, when: Option<Instant> },
}

/// A message an input heard: its port's id, the bytes, the frame-clock time.
type Heard = (String, Vec<u8>, f64);

pub struct LiveMidi {
    granted: bool,
    /// A request to answer at the next frame (the browser answers after the frame, too).
    asked: bool,
    /// Every port seen (inputs, then outputs), as subscribers see them.
    ports: Vec<MidiPort>,
    serial: u64,
    subs: Vec<Option<Vec<MidiEvent>>>,
    heard: Arc<Mutex<Vec<Heard>>>,
    inputs: HashMap<String, MidiInputConnection<()>>,
    out: Option<(mpsc::Sender<Out>, JoinHandle<()>)>,
    clock: Arc<Mutex<FrameClock>>,
    scanned: Option<Instant>,
}

impl Default for LiveMidi {
    fn default() -> Self {
        LiveMidi {
            granted: false,
            asked: false,
            ports: Vec::new(),
            serial: 0,
            subs: Vec::new(),
            heard: Arc::default(),
            inputs: HashMap::new(),
            out: None,
            clock: Arc::new(Mutex::new(FrameClock { ms: 0.0, at: Instant::now() })),
            scanned: None,
        }
    }
}

fn clock_of(c: &Mutex<FrameClock>) -> FrameClock {
    *c.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl LiveMidi {
    pub fn frame(&mut self, now_ms: f64) {
        *self.clock.lock().unwrap_or_else(std::sync::PoisonError::into_inner) =
            FrameClock { ms: now_ms, at: Instant::now() };
        if std::mem::take(&mut self.asked) {
            self.answer();
        }
        if self.granted && self.scanned.is_none_or(|t| t.elapsed() >= SCAN_EVERY) {
            self.scan();
        }
    }

    fn fan(&mut self, e: MidiEvent) {
        for events in self.subs.iter_mut().flatten() {
            events.push(e.clone());
        }
    }

    pub fn request(&mut self) {
        self.asked = true;
    }

    fn answer(&mut self) {
        if self.granted {
            self.fan(MidiEvent::Ready);
            return;
        }
        match (MidiInput::new(CLIENT), MidiOutput::new(CLIENT)) {
            (Ok(_), Ok(_)) => {
                self.granted = true;
                self.scan();
                self.fan(MidiEvent::Ready);
            }
            (Err(e), _) => self.fan(MidiEvent::Refused { name: "NotSupportedError".into(), message: e.to_string() }),
            (_, Err(e)) => self.fan(MidiEvent::Refused { name: "NotSupportedError".into(), message: e.to_string() }),
        }
    }

    /// The system's ports now: plug what's new, unplug what's gone.
    fn scan(&mut self) {
        self.scanned = Some(Instant::now());
        let mut now: Vec<(String, String, bool)> = Vec::new();
        if let Ok(m) = MidiInput::new(CLIENT) {
            now.extend(m.ports().iter().filter_map(|p| Some((p.id(), m.port_name(p).ok()?, true))));
        }
        if let Ok(m) = MidiOutput::new(CLIENT) {
            now.extend(m.ports().iter().filter_map(|p| Some((p.id(), m.port_name(p).ok()?, false))));
        }
        let gone: Vec<String> = self
            .ports
            .iter()
            .filter(|p| p.connected && !now.iter().any(|(id, _, input)| *id == p.id && *input == p.input))
            .map(|p| p.id.clone())
            .collect();
        for id in gone {
            for p in self.ports.iter_mut().filter(|p| p.id == id) {
                p.connected = false;
            }
            self.inputs.remove(&id);
            self.fan(MidiEvent::Unplug(id));
        }
        for (id, name, input) in now {
            if self.ports.iter().any(|p| p.id == id && p.input == input && p.connected) {
                continue;
            }
            self.serial += 1;
            let port = MidiPort { id: id.clone(), name, input, connected: true, serial: self.serial };
            match self.ports.iter().position(|p| p.id == id && p.input == input) {
                Some(i) => self.ports[i] = port.clone(),
                None => {
                    let at = if input { self.ports.iter().filter(|p| p.input).count() } else { self.ports.len() };
                    self.ports.insert(at, port.clone());
                }
            }
            if input {
                self.open_input(&id);
            }
            self.fan(MidiEvent::Plug(port));
        }
    }

    fn open_input(&mut self, id: &str) {
        let Ok(mut m) = MidiInput::new(CLIENT) else { return };
        // Web MIDI without sysex: timing and active sensing come through, sysex doesn't.
        m.ignore(Ignore::Sysex);
        let Some(port) = m.find_port_by_id(id) else { return };
        let (heard, clock, key) = (Arc::clone(&self.heard), Arc::clone(&self.clock), id.to_owned());
        let conn = m.connect(
            &port,
            "LATCH in",
            move |_, bytes, _| {
                let t = clock_of(&clock).now_ms();
                heard.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push((key.clone(), bytes.to_vec(), t));
            },
            (),
        );
        if let Ok(conn) = conn {
            self.inputs.insert(id.to_owned(), conn);
        }
    }

    pub fn subscribe(&mut self) -> (Ticket, Vec<MidiPort>) {
        self.subs.push(Some(Vec::new()));
        ((self.subs.len() - 1) as Ticket, self.ports.clone())
    }

    pub fn events(&mut self, sub: Ticket) -> Vec<MidiEvent> {
        let heard = std::mem::take(&mut *self.heard.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
        for (id, bytes, time_stamp) in heard {
            self.fan(MidiEvent::Message { id, bytes, time_stamp });
        }
        self.subs.get_mut(sub as usize).and_then(Option::as_mut).map(std::mem::take).unwrap_or_default()
    }

    pub fn unsubscribe(&mut self, sub: Ticket) {
        if let Some(s) = self.subs.get_mut(sub as usize) {
            *s = None;
        }
    }

    pub fn send(&mut self, id: &str, bytes: &[u8], at: Option<f64>) {
        let when = at.map(|ms| clock_of(&self.clock).instant(ms));
        let tx = &self.out.get_or_insert_with(sender).0;
        let _ = tx.send(Out::Send { id: id.to_owned(), bytes: bytes.to_vec(), when });
    }
}

impl Drop for LiveMidi {
    fn drop(&mut self) {
        self.inputs.clear();
        if let Some((tx, thread)) = self.out.take() {
            drop(tx);
            let _ = thread.join();
        }
    }
}

/// The thread that holds the outputs and sends, now or when due. It sends what's still queued
/// when the host goes (a note's end), then stops.
fn sender() -> (mpsc::Sender<Out>, JoinHandle<()>) {
    let (tx, rx) = mpsc::channel::<Out>();
    let thread = std::thread::spawn(move || {
        let mut outputs: HashMap<String, MidiOutputConnection> = HashMap::new();
        // Due sends in time order; the counter keeps sends due at once in the order made.
        let mut due: BTreeMap<(Instant, u64), (String, Vec<u8>)> = BTreeMap::new();
        let mut n = 0u64;
        let send = |outputs: &mut HashMap<String, MidiOutputConnection>, id: &str, bytes: &[u8]| {
            if !outputs.contains_key(id) {
                let Ok(m) = MidiOutput::new(CLIENT) else { return };
                let Some(port) = m.find_port_by_id(id) else { return };
                let Ok(conn) = m.connect(&port, "LATCH out") else { return };
                outputs.insert(id.to_owned(), conn);
            }
            if let Some(conn) = outputs.get_mut(id)
                && conn.send(bytes).is_err()
            {
                outputs.remove(id);
            }
        };
        let mut open = true;
        while open || !due.is_empty() {
            let next = due.keys().next().map(|(t, _)| *t);
            let got = match (open, next) {
                (true, Some(t)) => rx.recv_timeout(t.saturating_duration_since(Instant::now())),
                (true, None) => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                (false, Some(t)) => {
                    std::thread::sleep(t.saturating_duration_since(Instant::now()));
                    Err(RecvTimeoutError::Timeout)
                }
                (false, None) => break,
            };
            match got {
                Ok(Out::Send { id, bytes, when }) => match when {
                    Some(t) if t > Instant::now() => {
                        n += 1;
                        due.insert((t, n), (id, bytes));
                    }
                    _ => send(&mut outputs, &id, &bytes),
                },
                Err(RecvTimeoutError::Disconnected) => open = false,
                Err(RecvTimeoutError::Timeout) => {}
            }
            let now = Instant::now();
            while let Some(entry) = due.first_entry() {
                if entry.key().0 > now {
                    break;
                }
                let (id, bytes) = entry.remove();
                send(&mut outputs, &id, &bytes);
            }
        }
    });
    (tx, thread)
}
