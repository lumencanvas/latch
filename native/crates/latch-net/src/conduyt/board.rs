//! One open board (`openBoard`'s result) and every board of a flow ([`Conduyt`], the shared
//! state): the connection, the command queue, the pins being read, the timers and the close.

use super::wire::{self, Hello, Receiver, cmd, evt};
use super::*;
use indexmap::IndexMap;
use latch_core::net::{Net, SerialEvent, SerialIo, SerialOpen, Ticket};
use latch_core::shared::Shared;
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string};
use std::collections::{HashMap, VecDeque};

/// The SDK's command timeout (`SeqTracker`'s default).
const TIMEOUT_MS: f64 = 5000.0;
/// The longest Stop waits for queued cleanup commands before closing the port.
pub const CLOSE_DRAIN_MS: f64 = 1500.0;
/// Pins being read are polled this often.
const POLL_MS: f64 = 25.0;
/// A pin that can read analog (`PIN_CAP.ANALOG_IN`).
const CAP_ANALOG_IN: u8 = 1 << 3;
/// `ConduytDisconnectedError`'s message.
const DISCONNECTED: &str = "Device is not connected";

// ── Jobs ────────────────────────────────────────────────────────────────────────────────────────

/// Capability nodes' states, by node id (their `defineNodeState` stores, which a command's
/// continuation reaches into).
pub type Nodes = HashMap<String, NodeSt>;

/// A capability node's state (`ConduytNodeState`).
#[derive(Debug, Clone, Default)]
pub struct NodeSt {
    pub owner: String,
    /// The board it is attached to (its handle id).
    pub board: Option<u64>,
    pub error: String,
    pub setup_key: String,
    pub setting_up: bool,
    pub extra: Extra,
}

/// A capability node's own state (`st.extra`).
#[derive(Debug, Clone, Default)]
pub enum Extra {
    #[default]
    None,
    AnalogIn {
        smooth: Option<f64>,
    },
    DigitalIn {
        last: Option<bool>,
    },
    /// The servo's module id, once attached.
    Servo(Option<u8>),
    /// The screen's module id, once begun.
    Oled(Option<u8>),
    Encoder {
        enc: Option<u8>,
        count: Option<f64>,
        last_poll: f64,
        prev: Option<f64>,
        reset_high: bool,
    },
    Dht {
        dht: Option<u8>,
        last_read: f64,
        temperature: Option<f64>,
        humidity: Option<f64>,
    },
    NeoPixel {
        strip: Option<u8>,
        level: f64,
    },
    Stepper {
        stepper: Option<u8>,
        target: Option<f64>,
        position: f64,
        moving: bool,
        seen: f64,
        stop_high: bool,
    },
    Datastream {
        value: Value,
        last_poll: f64,
        seq: u64,
        no_reads: bool,
    },
}

type Effect = Box<dyn FnOnce(&mut Board, &mut Nodes) + Send>;
/// What runs on a command's reply; an error ends the job as a throw there would.
type After = Box<dyn FnOnce(&mut Board, &mut Nodes, &[u8]) -> Result<(), JsErr> + Send>;
/// What a job does when it starts (`fn(device)` up to its first await): its steps.
pub type Build = Box<dyn FnOnce(&mut Board, &mut Nodes) -> Vec<Step> + Send>;
/// `run(fn).then(ok, err)`: the job's result, its error already described.
pub type Then = Box<dyn FnOnce(&mut Board, &mut Nodes, Result<(), String>) + Send>;
/// A `send`'s `onError`.
pub type OnError = Box<dyn FnOnce(&mut Board, &mut Nodes, String) + Send>;

pub enum Step {
    /// A command, awaited: on success `after` gets the reply's payload; a failure ends the job
    /// unless `ignore` (`.catch(() => {})`).
    Cmd { ty: u8, payload: Vec<u8>, ignore: bool, after: Option<After> },
    /// What the JavaScript does between commands.
    Effect(Effect),
    /// It throws here.
    Fail(JsErr),
}

impl Step {
    pub fn cmd(ty: u8, payload: Vec<u8>) -> Step {
        Step::Cmd { ty, payload, ignore: false, after: None }
    }
    pub fn then(ty: u8, payload: Vec<u8>, after: impl FnOnce(&mut Board, &mut Nodes, &[u8]) + Send + 'static) -> Step {
        Step::Cmd {
            ty,
            payload,
            ignore: false,
            after: Some(Box::new(move |b, n, p| {
                after(b, n, p);
                Ok(())
            })),
        }
    }
    /// A command whose reply's handling may throw.
    pub fn then_try(
        ty: u8,
        payload: Vec<u8>,
        after: impl FnOnce(&mut Board, &mut Nodes, &[u8]) -> Result<(), JsErr> + Send + 'static,
    ) -> Step {
        Step::Cmd { ty, payload, ignore: false, after: Some(Box::new(after)) }
    }
    pub fn effect(f: impl FnOnce(&mut Board, &mut Nodes) + Send + 'static) -> Step {
        Step::Effect(Box::new(f))
    }
}

/// Where a failing job's error goes.
enum Catch {
    /// Out of the job: `run(…)` rejects.
    Throw,
    /// `send`'s catch with no `onError`: the board's error.
    Board,
    /// `send`'s catch: its `onError`.
    To(OnError),
}

enum Job {
    /// `run(fn)`.
    Run { build: Build, then: Then },
    /// `send(channel, …)`: the newest command waiting for `channel`, if any is when it starts.
    Send(String),
}

struct Running {
    steps: VecDeque<Step>,
    then: Option<Then>,
    catch: Catch,
    /// The command awaited (its sequence number, what runs on success, whether a failure is
    /// ignored), and its outcome once in.
    awaiting: Option<(u8, Option<After>, bool)>,
    outcome: Option<Result<Vec<u8>, JsErr>>,
}

/// The newest command waiting for a channel (`send`).
struct Waiting {
    build: Build,
    on_error: Option<OnError>,
}

pub struct Watch {
    pub pin: PinId,
    pub label: String,
    pub mode: ReadMode,
    pub value: Option<f64>,
    pub error: String,
    pub token: u64,
}

// ── The SDK's device ────────────────────────────────────────────────────────────────────────────

/// `ConduytDevice` on a `WebSerialTransport`.
struct Device {
    ticket: Ticket,
    seq: u8,
    /// Commands awaiting an answer: sequence → their timeout timer.
    pending: HashMap<u8, u64>,
    rx: Receiver,
    /// The transport's `connected`: false once the read loop ends.
    connected: bool,
    /// The read loop runs (its reader is cancelled on disconnect).
    reading: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Status {
    Connecting,
    Connected,
    Error,
    Closed,
}

/// Where the connection stands (`openBoard`'s async part).
enum Conn {
    /// Waiting for the last connection to this port to finish closing (`closing.get(key)`).
    AfterClose(u64),
    /// About to open.
    Start,
    /// The port opening, where the host answers later.
    Opening(Ticket),
    /// HELLO sent with this sequence number, and its outcome once in.
    Hello(u8, Option<Result<Vec<u8>, JsErr>>),
    /// Settled: connected (the device is in `device`), or failed.
    Done,
}

/// `close()`'s async part.
enum Closing {
    /// Waiting for the zero timer.
    Zero,
    /// Waiting for the queue to run dry, or for the deadline's timer.
    Drain { timer: Option<u64> },
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum TimerKind {
    Poll,
    Timeout(u8),
    CloseZero,
    CloseRace,
}

struct Timer {
    id: u64,
    due: f64,
    kind: TimerKind,
}

/// Timer ids, shared by every board: one fake clock orders them all.
static NEXT_TIMER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// One open board, shared by every CONDUYT node wired to its Board node.
pub struct Board {
    pub id: u64,
    /// The Board node's id (`resourceKey`).
    pub key: String,
    port: u64,
    baud: Value,
    pub status: Status,
    pub error: Option<String>,
    pub firmware: String,
    pub pin_count: usize,
    pub modules: Vec<String>,
    pub datastreams: Vec<wire::Datastream>,
    pub analog_pins: Vec<u32>,
    hello: Option<Hello>,
    conn: Conn,
    device: Option<Device>,
    /// Writes still going, each with its command's sequence number.
    writing: Vec<(u8, Ticket)>,
    jobs: VecDeque<Job>,
    running: Option<Running>,
    pub closed: bool,
    closing: Option<Closing>,
    /// `close()`'s deadline, on the timer clock.
    deadline: f64,
    /// The close finished (`closing` resolved): a new connection to the port may open.
    close_done: bool,
    sent: HashMap<String, String>,
    waiting: HashMap<String, Waiting>,
    pub watches: IndexMap<String, Watch>,
    pushed: HashMap<String, (Value, u64)>,
    push_seq: u64,
    /// The stepper's arrivals so far, and where it last arrived.
    pub stepper_done: (u64, i32),
    watch_token: u64,
    poll_timer: Option<u64>,
    claims: IndexMap<String, String>,
    // The Board node's built-in pins (1.6 flows).
    servo: Option<u8>,
    servo_pin: f64,
    pixels: Option<u8>,
    pixel_setup: String,
    pixel_busy: bool,
    pixel_next: Option<(f64, f64, Vec<[f64; 3]>)>,
    timers: Vec<Timer>,
    /// The timer clock: the frame's, or a firing timer's own time.
    pub(crate) now: f64,
}

impl Board {
    fn new(id: u64, key: String, port: u64, baud: Value, after: Option<u64>, now: f64) -> Board {
        Board {
            id,
            key,
            port,
            baud,
            status: Status::Connecting,
            error: None,
            firmware: String::new(),
            pin_count: 0,
            modules: Vec::new(),
            datastreams: Vec::new(),
            analog_pins: Vec::new(),
            hello: None,
            conn: after.map_or(Conn::Start, Conn::AfterClose),
            writing: Vec::new(),
            device: None,
            jobs: VecDeque::new(),
            running: None,
            closed: false,
            closing: None,
            deadline: 0.0,
            close_done: false,
            sent: HashMap::new(),
            waiting: HashMap::new(),
            watches: IndexMap::new(),
            pushed: HashMap::new(),
            push_seq: 0,
            stepper_done: (0, 0),
            watch_token: 0,
            poll_timer: None,
            claims: IndexMap::new(),
            servo: None,
            servo_pin: -1.0,
            pixels: None,
            pixel_setup: String::new(),
            pixel_busy: false,
            pixel_next: None,
            timers: Vec::new(),
            now,
        }
    }

    /// What nodes pass down their wires: a handle naming this board.
    pub fn handle(&self) -> Value {
        Value::Opaque(format!("handle:conduyt-board#{}", self.id))
    }

    fn set_timer(&mut self, delay: f64, kind: TimerKind) -> u64 {
        let id = NEXT_TIMER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.timers.push(Timer { id, due: self.now + delay, kind });
        id
    }

    fn clear_timer(&mut self, id: u64) {
        self.timers.retain(|t| t.id != id);
    }

    /// `d.module(name)`: the module's id, or the error it throws.
    pub fn module(&self, name: &str) -> Result<u8, JsErr> {
        self.hello
            .as_ref()
            .and_then(|h| h.modules.iter().find(|m| m.name == name))
            .map(|m| m.id)
            .ok_or_else(|| JsErr::Capability(format!("Module \"{name}\" not found")))
    }

    // ── The queue ───────────────────────────────────────────────────────────────────────────

    /// `run(fn).then(…)`.
    pub fn run(&mut self, build: Build, then: Then) {
        self.jobs.push_back(Job::Run { build, then });
    }

    /// `send(channel, fn, onError)`: the newest command per channel waits; one job runs it.
    pub fn send(&mut self, channel: &str, build: Build, on_error: Option<OnError>) {
        let queued = self.waiting.contains_key(channel);
        self.waiting.insert(channel.to_owned(), Waiting { build, on_error });
        if !queued {
            self.jobs.push_back(Job::Send(channel.to_owned()));
        }
    }

    /// `changed(channel, value)`.
    pub fn changed(&mut self, channel: &str, value: &Value) -> bool {
        let v = json_key(value);
        if self.sent.get(channel) == Some(&v) {
            return false;
        }
        self.sent.insert(channel.to_owned(), v);
        true
    }

    /// `forget(prefix)`.
    pub fn forget(&mut self, prefix: &str) {
        self.sent.retain(|k, _| !k.starts_with(prefix));
    }

    /// `runShown`: a failure shows as the Board node's error.
    fn run_shown(&mut self, build: Build) {
        self.run(build, Box::new(shown));
    }

    // ── Pins read ───────────────────────────────────────────────────────────────────────────

    fn read_failed(&mut self, owner: &str, token: u64, message: &str) {
        let closed = self.closed;
        let Some(w) = self.watches.get_mut(owner) else { return };
        if w.token != token || closed {
            return;
        }
        w.error = explain_read_error(message, &w.label, w.mode, &self.analog_pins);
        if owner == "legacy" {
            self.error = Some(w.error.clone());
        }
    }

    /// `poll()`.
    fn poll(&mut self) {
        self.poll_timer = None;
        if self.closed || self.watches.is_empty() {
            return;
        }
        let reads: Vec<(String, u64, PinId, ReadMode)> =
            self.watches.iter().map(|(o, w)| (o.clone(), w.token, w.pin.clone(), w.mode)).collect();
        for (owner, token, pin, mode) in reads {
            let (o1, o2) = (owner.clone(), owner.clone());
            self.send(
                &format!("in:{owner}"),
                Box::new(move |_, _| {
                    let num = match sdk_pin(&pin) {
                        Ok((n, _)) => n,
                        Err(e) => return vec![Step::Fail(e)],
                    };
                    let m = if mode == ReadMode::Analog { 0x03 } else { 0x00 };
                    vec![Step::then(cmd::PIN_READ, vec![u8_of(num), m], move |b, _, resp| {
                        let v = if resp.len() >= 3 {
                            f64::from(u16::from(resp[1]) | (u16::from(resp[2]) << 8))
                        } else {
                            0.0
                        };
                        let Some(w) = b.watches.get_mut(&o1) else { return };
                        if w.token != token {
                            return;
                        }
                        w.value = Some(v);
                        if !w.error.is_empty() {
                            let clear = o1 == "legacy" && b.error.as_deref() == Some(w.error.as_str());
                            w.error.clear();
                            if clear {
                                b.error = None;
                            }
                        }
                    })]
                }),
                Some(Box::new(move |b, _, m| b.read_failed(&o2, token, &m))),
            );
        }
        self.poll_timer = Some(self.set_timer(POLL_MS, TimerKind::Poll));
    }

    /// `watch(owner, pin, mode)`: keep `pin` read for `owner`.
    pub fn watch(&mut self, owner: &str, pin: &str, mode: ReadMode) {
        let id = pin_id(pin);
        if let Some(cur) = self.watches.get(owner)
            && cur.pin == id
            && cur.mode == mode
        {
            return;
        }
        self.watch_token += 1;
        let token = self.watch_token;
        self.watches.insert(
            owner.to_owned(),
            Watch { pin: id.clone(), label: pin.to_owned(), mode, value: None, error: String::new(), token },
        );
        let o = owner.to_owned();
        self.send(
            &format!("in-mode:{owner}"),
            Box::new(move |_, _| {
                let num = match sdk_pin(&id) {
                    Ok((n, _)) => n,
                    Err(e) => return vec![Step::Fail(e)],
                };
                let code = match mode {
                    ReadMode::Analog => 0x03,
                    ReadMode::Pullup => 0x04,
                    ReadMode::Digital => 0x00,
                };
                vec![Step::cmd(cmd::PIN_MODE, vec![u8_of(num), code])]
            }),
            Some(Box::new(move |b, _, m| b.read_failed(&o, token, &m))),
        );
        if self.device.is_some() && self.poll_timer.is_none() {
            self.poll();
        }
    }

    /// `unwatch(owner)`.
    pub fn unwatch(&mut self, owner: &str) {
        if owner == "legacy"
            && let Some(w) = self.watches.get(owner)
            && !w.error.is_empty()
            && self.error.as_deref() == Some(w.error.as_str())
        {
            self.error = None;
        }
        self.watches.shift_remove(owner);
        self.waiting.remove(&format!("in:{owner}"));
    }

    pub fn value(&self, owner: &str) -> Option<f64> {
        self.watches.get(owner).and_then(|w| w.value)
    }

    pub fn read_error(&self, owner: &str) -> String {
        self.watches.get(owner).map(|w| w.error.clone()).unwrap_or_default()
    }

    pub fn datastream_value(&self, name: &str) -> Option<&(Value, u64)> {
        self.pushed.get(name)
    }

    /// `claim(module, owner)`: `None` when it's `owner`'s, else why not.
    pub fn claim(&mut self, module: &str, owner: &str) -> Option<String> {
        if let Some(by) = self.claims.get(module)
            && by != owner
        {
            return Some(format!("another node already drives this board's {module} (the firmware has one)"));
        }
        self.claims.insert(module.to_owned(), owner.to_owned());
        None
    }

    pub fn release(&mut self, owner: &str) {
        self.claims.retain(|_, o| o != owner);
    }

    // ── The Board node's built-in pins ──────────────────────────────────────────────────────

    /// `board.input`.
    pub fn input(&self) -> Option<f64> {
        self.value("legacy")
    }

    /// `setOutput(pin, mode, value)`.
    pub fn set_output(&mut self, pin: f64, pwm: bool, value: f64) {
        if pin < 0.0 || self.device.is_none() {
            return;
        }
        let v = if pwm {
            js_round(js_max(0.0, js_min(255.0, value)))
        } else if value != 0.0 && !value.is_nan() {
            1.0
        } else {
            0.0
        };
        let p = number_to_string(pin);
        let code = if pwm { 0x02 } else { 0x01 };
        if self.changed(&format!("out-mode:{p}"), &Value::Str(if pwm { "pwm" } else { "digital" }.into())) {
            self.run_shown(Box::new(move |_, _| vec![Step::cmd(cmd::PIN_MODE, vec![u8_of(pin), code])]));
        }
        if self.changed(&format!("out:{p}"), &Value::Num(v)) {
            self.send(
                &format!("out:{p}"),
                Box::new(move |_, _| vec![Step::cmd(cmd::PIN_WRITE, vec![u8_of(pin), low_byte(v)])]),
                None,
            );
        }
    }

    /// `setInput(pin, mode)`.
    pub fn set_input(&mut self, pin: &str, mode: ReadMode) {
        if pin.is_empty() {
            self.unwatch("legacy");
        } else {
            self.watch("legacy", pin, mode);
        }
    }

    /// `setServo(pin, angle)`.
    pub fn set_servo(&mut self, pin: f64, angle: f64) {
        if self.device.is_none() {
            return;
        }
        if pin != self.servo_pin {
            let old = self.servo;
            self.servo_pin = pin;
            self.sent.remove("servo");
            self.run_shown(Box::new(move |b, _| {
                let mut steps = Vec::new();
                if let Some(id) = old {
                    steps.push(Step::Cmd { ty: cmd::MOD_CMD, payload: vec![id, 0x04], ignore: true, after: None });
                }
                steps.push(Step::effect(|b, _| b.servo = None));
                if pin < 0.0 {
                    return steps;
                }
                // `new ConduytServo(d)` looks the module up (HELLO's, fixed by now), then attaches.
                steps.push(match b.module("servo") {
                    Err(e) => Step::Fail(e),
                    Ok(id) => Step::then(cmd::MOD_CMD, servo_attach(id, pin, 544.0, 2400.0), move |b, _, _| {
                        b.servo = Some(id)
                    }),
                });
                steps
            }));
        }
        if pin < 0.0 {
            return;
        }
        let a = js_round(js_max(0.0, js_min(180.0, angle)));
        if self.changed("servo", &Value::Num(a)) {
            self.send(
                "servo",
                Box::new(move |b, _| match b.servo {
                    Some(id) => vec![Step::cmd(cmd::MOD_CMD, vec![id, 0x02, low_byte(a)])],
                    None => Vec::new(),
                }),
                None,
            );
        }
    }

    /// `setPixels(setup, colors)`.
    pub fn set_pixels(&mut self, pin: f64, count: f64, colors: Vec<[f64; 3]>) {
        if self.device.is_none() || pin < 0.0 || count <= 0.0 {
            return;
        }
        let mut setup = latch_value::Map::new();
        setup.insert("pin".into(), Value::Num(pin));
        setup.insert("count".into(), Value::Num(count));
        let key = Value::array(vec![Value::Object(std::sync::Arc::new(setup)), colors_value(&colors)]);
        if !self.changed("pixels", &key) {
            return;
        }
        self.pixel_next = Some((pin, count, colors));
        if !self.pixel_busy {
            self.drain_pixels();
        }
    }

    /// `drain()`: one strip update running, the newest waiting.
    fn drain_pixels(&mut self) {
        let Some((pin, count, colors)) = self.pixel_next.take() else {
            self.pixel_busy = false;
            return;
        };
        self.pixel_busy = true;
        self.run(
            Box::new(move |b, _| {
                let k = format!("{}:{}", number_to_string(pin), number_to_string(count));
                let mut steps = Vec::new();
                let id = match b.pixels {
                    Some(id) if k == b.pixel_setup => id,
                    _ => match b.module("neopixel") {
                        Err(e) => return vec![Step::Fail(e)],
                        Ok(id) => {
                            steps.push(Step::then(cmd::MOD_CMD, neopixel_begin(id, pin, count), move |b, _, _| {
                                b.pixels = Some(id);
                                b.pixel_setup = k;
                            }));
                            id
                        }
                    },
                };
                let mut i = 0.0;
                while i < count {
                    let c = colors.get(i as usize).or(colors.last()).copied().unwrap_or([0.0; 3]);
                    steps.push(Step::cmd(cmd::MOD_CMD, neopixel_set(id, i, c)));
                    i += 1.0;
                }
                steps.push(Step::cmd(cmd::MOD_CMD, vec![id, 0x05]));
                steps
            }),
            Box::new(|b, n, r| {
                shown(b, n, r);
                b.drain_pixels(); // `void queue.then(drain)`
            }),
        );
    }

    // ── Running ─────────────────────────────────────────────────────────────────────────────

    /// `_sendCommand`: written, its answer awaited; its sequence number, or the error it threw.
    fn write(&mut self, net: &mut dyn Net, ty: u8, payload: &[u8]) -> Result<u8, JsErr> {
        let d = match self.device.as_mut() {
            Some(d) if d.connected => d,
            _ => return Err(JsErr::Plain(DISCONNECTED.into())),
        };
        let seq = d.seq;
        d.seq = d.seq.wrapping_add(1);
        let ticket = d.ticket;
        // `track(seq)` sets the timeout before the write.
        let timer = self.set_timer(TIMEOUT_MS, TimerKind::Timeout(seq));
        if let Some(d) = self.device.as_mut() {
            d.pending.insert(seq, timer);
        }
        match net.serial_write(ticket, &wire::frame(ty, seq, payload)) {
            SerialIo::Done(Err(e)) => return Err(JsErr::Plain(e)),
            SerialIo::Done(Ok(())) => {}
            SerialIo::Pending(io) => self.writing.push((seq, io)),
        }
        Ok(seq)
    }

    /// An answer (or a timeout, or the device going) for command `seq`.
    fn settled(&mut self, seq: u8, outcome: Result<Vec<u8>, JsErr>) {
        let Some(timer) = self.device.as_mut().and_then(|d| d.pending.remove(&seq)) else { return };
        self.clear_timer(timer);
        self.deliver(seq, outcome);
    }

    fn deliver(&mut self, seq: u8, outcome: Result<Vec<u8>, JsErr>) {
        if let Conn::Hello(s, out @ None) = &mut self.conn
            && *s == seq
        {
            *out = Some(outcome);
            return;
        }
        if let Some(r) = self.running.as_mut()
            && r.outcome.is_none()
            && r.awaiting.as_ref().is_some_and(|a| a.0 == seq)
        {
            r.outcome = Some(outcome);
        }
    }

    /// What the port said: answers settle their commands, events reach the board's listeners.
    fn heard(&mut self, bytes: &[u8]) {
        let Some(d) = self.device.as_mut() else { return };
        let packets = d.rx.feed(bytes);
        for p in packets {
            match p.ty {
                evt::ACK | evt::PONG => self.settled(p.seq, Ok(Vec::new())),
                evt::NAK => {
                    if let Some(&code) = p.payload.first() {
                        self.settled(p.seq, Err(JsErr::Nak { code, seq: p.seq }));
                    }
                }
                evt::HELLO_RESP
                | evt::PIN_READ_RESP
                | evt::I2C_READ_RESP
                | evt::SPI_XFER_RESP
                | evt::MOD_RESP
                | evt::DS_READ_RESP => self.settled(p.seq, Ok(p.payload)),
                // The listeners exist from the connection on.
                _ if self.status != Status::Connected || self.closed => {}
                evt::MOD_EVENT => {
                    let stepper =
                        self.hello.as_ref().and_then(|h| h.modules.iter().find(|m| m.name == "stepper")).map(|m| m.id);
                    if let Some(at) = stepper_arrival(&p.payload, stepper) {
                        self.stepper_done.0 += 1;
                        self.stepper_done.1 = at;
                    }
                }
                evt::DS_EVENT => {
                    let ds =
                        p.payload.first().and_then(|&i| self.datastreams.iter().find(|d| d.index == usize::from(i)));
                    if let Some(ds) = ds {
                        let v = decode_pushed_datastream(ds.ty, ds.index, &p.payload);
                        self.push_seq += 1;
                        self.pushed.insert(ds.name.clone(), (v, self.push_seq));
                    }
                }
                _ => {}
            }
            if self.device.is_none() {
                return;
            }
        }
    }

    /// The transport's `disconnect()`: its reader cancelled, if the read loop still runs.
    fn drop_transport(&mut self, net: &mut dyn Net) {
        if let Some(d) = self.device.take() {
            for timer in d.pending.values() {
                self.timers.retain(|t| t.id != *timer);
            }
            if d.reading {
                net.serial_close(d.ticket);
            }
        }
    }

    /// Run whatever can run now; true if anything did.
    /// One pass at what can run now; true if anything did.
    fn step(&mut self, net: &mut dyn Net, nodes: &mut Nodes, others_closed: &dyn Fn(u64) -> bool) -> bool {
        self.step_writes(net);
        let a = self.step_conn(net, others_closed);
        let b = self.step_jobs(net, nodes);
        let c = self.step_close(net, nodes);
        a || b || c
    }

    /// Writes that ended: one that failed fails its command.
    fn step_writes(&mut self, net: &mut dyn Net) {
        for (seq, io) in std::mem::take(&mut self.writing) {
            match net.serial_written(io, false) {
                Some(Ok(())) => {}
                Some(Err(e)) => self.settled(seq, Err(JsErr::Plain(e))),
                None => self.writing.push((seq, io)),
            }
        }
    }

    /// The port opened, or didn't: the board is asked who it is.
    fn port_opened(&mut self, net: &mut dyn Net, opened: Result<Ticket, String>) {
        self.conn = Conn::Done;
        let ticket = match opened {
            Err(m) => return self.fail_connect(net, m),
            Ok(ticket) => ticket,
        };
        self.device = Some(Device {
            ticket,
            seq: 0,
            pending: HashMap::new(),
            rx: Receiver::default(),
            connected: true,
            reading: true,
        });
        match self.write(net, cmd::HELLO, &[]) {
            Ok(seq) => self.conn = Conn::Hello(seq, None),
            Err(e) => self.fail_connect(net, describe(&e)),
        }
    }

    fn step_conn(&mut self, net: &mut dyn Net, others_closed: &dyn Fn(u64) -> bool) -> bool {
        match &mut self.conn {
            Conn::AfterClose(other) => {
                if !others_closed(*other) {
                    return false;
                }
                self.conn = Conn::Start;
                true
            }
            Conn::Start => {
                self.conn = Conn::Done;
                if self.closed {
                    return true;
                }
                match net.serial_open_port(self.port, &self.baud) {
                    SerialOpen::Done(opened) => self.port_opened(net, opened),
                    SerialOpen::Pending(ticket) => self.conn = Conn::Opening(ticket),
                }
                true
            }
            Conn::Opening(ticket) => {
                let Some(opened) = net.serial_opened(*ticket, false) else { return false };
                self.port_opened(net, opened);
                true
            }
            Conn::Hello(_, outcome @ Some(_)) => {
                let outcome = outcome.take().unwrap();
                self.conn = Conn::Done;
                match outcome.map_err(|e| describe(&e)).and_then(|p| wire::parse_hello(&p)) {
                    Err(m) => self.fail_connect(net, m),
                    Ok(hello) => {
                        if self.closed {
                            self.drop_transport(net);
                            return true;
                        }
                        self.firmware =
                            format!("{} {}", hello.firmware, hello.version.map(|v| v.to_string()).join("."));
                        self.pin_count = hello.pins.len();
                        self.modules = hello.modules.iter().map(|m| m.name.clone()).collect();
                        self.datastreams = hello.datastreams.clone();
                        self.analog_pins = (0u32..)
                            .zip(&hello.pins)
                            .filter(|(_, c)| **c & CAP_ANALOG_IN != 0)
                            .map(|(p, _)| p)
                            .collect();
                        self.hello = Some(hello);
                        self.status = Status::Connected;
                        if !self.watches.is_empty() && self.poll_timer.is_none() {
                            self.poll();
                        }
                    }
                }
                true
            }
            Conn::Hello(_, None) | Conn::Done => false,
        }
    }

    /// The connection failed: the transport closed, the error shown.
    fn fail_connect(&mut self, net: &mut dyn Net, message: String) {
        self.drop_transport(net);
        self.status = Status::Error;
        self.error = Some(message);
    }

    fn step_jobs(&mut self, net: &mut dyn Net, nodes: &mut Nodes) -> bool {
        let mut progress = false;
        loop {
            if self.running.is_none() {
                let Some(job) = self.jobs.pop_front() else { return progress };
                progress = true;
                if !self.start(job, nodes) {
                    continue;
                }
            }
            let r = self.running.as_mut().unwrap();
            if let Some(outcome) = r.outcome.take() {
                progress = true;
                let (_, after, ignore) = r.awaiting.take().unwrap();
                match outcome {
                    Ok(payload) => {
                        if let Some(a) = after
                            && let Err(e) = a(self, nodes, &payload)
                        {
                            self.fail(e, nodes);
                            continue;
                        }
                    }
                    Err(e) if !ignore => {
                        self.fail(e, nodes);
                        continue;
                    }
                    Err(_) => {}
                }
            }
            let r = self.running.as_mut().unwrap();
            if r.awaiting.is_some() {
                return progress;
            }
            progress = true;
            match r.steps.pop_front() {
                None => self.finish(Ok(()), nodes),
                Some(Step::Effect(f)) => f(self, nodes),
                Some(Step::Fail(e)) => self.fail(e, nodes),
                Some(Step::Cmd { ty, payload, ignore, after }) => {
                    let outcome = self.write(net, ty, &payload);
                    let r = self.running.as_mut().unwrap();
                    match outcome {
                        Ok(seq) => r.awaiting = Some((seq, after, ignore)),
                        Err(e) => {
                            r.awaiting = Some((0, after, ignore));
                            r.outcome = Some(Err(e));
                        }
                    }
                }
            }
        }
    }

    /// A job starts (`queue.then(…)`): run's check, then its body up to the first command. False
    /// when it ended there.
    fn start(&mut self, job: Job, nodes: &mut Nodes) -> bool {
        let (steps, then, catch) = if self.closed || self.device.is_none() {
            // `run` throws before the body; `send`'s own catch swallows it.
            let then = match job {
                Job::Run { then, .. } => Some(then),
                Job::Send(_) => None,
            };
            if let Some(then) = then {
                then(self, nodes, Err("the board is not connected".into()));
            }
            return false;
        } else {
            match job {
                Job::Run { build, then } => (build(self, nodes), Some(then), Catch::Throw),
                Job::Send(channel) => match self.waiting.remove(&channel) {
                    None => (Vec::new(), None, Catch::Board),
                    Some(w) => {
                        let catch = w.on_error.map_or(Catch::Board, Catch::To);
                        ((w.build)(self, nodes), None, catch)
                    }
                },
            }
        };
        self.running = Some(Running { steps: steps.into(), then, catch, awaiting: None, outcome: None });
        true
    }

    fn fail(&mut self, e: JsErr, nodes: &mut Nodes) {
        let m = describe(&e);
        let r = self.running.as_mut().unwrap();
        match std::mem::replace(&mut r.catch, Catch::Throw) {
            Catch::Throw => self.finish(Err(m), nodes),
            Catch::Board => {
                self.error = Some(m);
                self.finish(Ok(()), nodes);
            }
            Catch::To(f) => {
                f(self, nodes, m);
                self.finish(Ok(()), nodes);
            }
        }
    }

    fn finish(&mut self, result: Result<(), String>, nodes: &mut Nodes) {
        let r = self.running.take().unwrap();
        if let Some(then) = r.then {
            then(self, nodes, result);
        }
    }

    fn step_close(&mut self, net: &mut dyn Net, nodes: &mut Nodes) -> bool {
        match self.closing {
            Some(Closing::Drain { timer }) => {
                let idle = self.running.is_none() && self.jobs.is_empty();
                if idle || self.deadline - self.now <= 0.0 {
                    if let Some(t) = timer {
                        self.clear_timer(t);
                    }
                    self.finish_close(net, nodes);
                    return true;
                }
                if timer.is_none() {
                    let t = self.set_timer(self.deadline - self.now, TimerKind::CloseRace);
                    self.closing = Some(Closing::Drain { timer: Some(t) });
                }
                false
            }
            _ => false,
        }
    }

    /// `close()`'s end: closed, the device disconnected (a command awaiting fails), the port
    /// free for the next connection.
    fn finish_close(&mut self, net: &mut dyn Net, nodes: &mut Nodes) {
        self.closing = None;
        self.closed = true;
        self.status = Status::Closed;
        self.waiting.clear();
        // `d.disconnect()`: every command awaiting fails, then the transport closes.
        let pending: Vec<u8> = self.device.as_ref().map(|d| d.pending.keys().copied().collect()).unwrap_or_default();
        for seq in pending {
            self.settled(seq, Err(JsErr::Plain(DISCONNECTED.into())));
        }
        self.drop_transport(net);
        self.close_done = true;
        let _ = nodes;
    }

    /// `close()`: reads stop now; the port closes once the queue has run dry (at most
    /// [`CLOSE_DRAIN_MS`]), from the next frame on.
    pub fn close(&mut self) {
        if self.closed || self.closing.is_some() {
            return;
        }
        self.watches.clear();
        if let Some(t) = self.poll_timer.take() {
            self.clear_timer(t);
        }
        self.deadline = self.now + CLOSE_DRAIN_MS;
        self.set_timer(0.0, TimerKind::CloseZero);
        self.closing = Some(Closing::Zero);
    }

    /// Fire timer `t` at its own time.
    fn fire(&mut self, t: Timer) {
        self.now = t.due;
        match t.kind {
            TimerKind::Poll => {
                if self.poll_timer == Some(t.id) {
                    self.poll();
                }
            }
            TimerKind::Timeout(seq) => {
                if self.device.as_ref().is_some_and(|d| d.pending.get(&seq) == Some(&t.id)) {
                    self.device.as_mut().unwrap().pending.remove(&seq);
                    self.deliver(seq, Err(JsErr::Timeout));
                }
            }
            TimerKind::CloseZero => {
                if matches!(self.closing, Some(Closing::Zero)) {
                    self.closing = Some(Closing::Drain { timer: None });
                }
            }
            TimerKind::CloseRace => {
                if matches!(self.closing, Some(Closing::Drain { timer: Some(id) }) if id == t.id) {
                    // The race is lost to the timer: close however the queue stands.
                    self.deadline = t.due;
                }
            }
        }
    }

    /// The clock went back to `now` (Play after Stop): its timers and close deadline move with it.
    fn rebase(&mut self, now: f64) {
        let by = now - self.now;
        for t in &mut self.timers {
            t.due += by;
        }
        self.deadline += by;
        self.now = now;
    }
}

/// `runShown`'s handlers.
fn shown(b: &mut Board, _: &mut Nodes, r: Result<(), String>) {
    match r {
        Ok(()) => {
            if b.status == Status::Connected {
                b.error = None;
            }
        }
        Err(m) => {
            if !b.closed {
                b.error = Some(m);
            }
        }
    }
}

/// `x & 0xFF`.
fn low_byte(x: f64) -> u8 {
    (latch_value::number::to_int32(x) & 0xff) as u8
}

/// The servo module's attach (0x01): pin, then the pulse range in µs (LE).
pub fn servo_attach(id: u8, pin: f64, min_us: f64, max_us: f64) -> Vec<u8> {
    let (lo, hi) = (latch_value::number::to_int32(min_us), latch_value::number::to_int32(max_us));
    vec![id, 0x01, u8_of(pin), (lo & 0xff) as u8, ((lo >> 8) & 0xff) as u8, (hi & 0xff) as u8, ((hi >> 8) & 0xff) as u8]
}

/// The NeoPixel module's begin (0x01): pin, count (LE), type 0.
pub fn neopixel_begin(id: u8, pin: f64, count: f64) -> Vec<u8> {
    let n = latch_value::number::to_int32(count);
    vec![id, 0x01, u8_of(pin), (n & 0xff) as u8, ((n >> 8) & 0xff) as u8, 0]
}

/// The NeoPixel module's setPixel (0x02): index (LE), r, g, b.
pub fn neopixel_set(id: u8, index: f64, c: [f64; 3]) -> Vec<u8> {
    let i = latch_value::number::to_int32(index);
    vec![id, 0x02, (i & 0xff) as u8, ((i >> 8) & 0xff) as u8, u8_of(c[0]), u8_of(c[1]), u8_of(c[2])]
}

// ── Every board ─────────────────────────────────────────────────────────────────────────────────

/// Every board of a flow, the ports chosen, and the capability nodes' states.
#[derive(Default)]
pub struct Conduyt {
    boards: IndexMap<u64, Board>,
    next_board: u64,
    /// The port each Board node chose (`ports`, kept for the session): `None` when the chooser
    /// was cancelled.
    pub ports: HashMap<String, Option<u64>>,
    pub nodes: Nodes,
    /// The frame last pumped.
    frame: Option<(u64, u64)>,
    /// The last clock reading seen (where Stop's closes start from).
    now: f64,
}

impl Shared for Conduyt {
    /// Stop: each capability node's dispose queues its cleanup on a connected board (stepper
    /// stop, servo detach, strip off, display clear), then each Board's `close()` lets the queue
    /// run dry (at most [`CLOSE_DRAIN_MS`]) before the port closes. That goes on after Stop: a live
    /// host keeps calling [`Shared::between_frames`] while [`Shared::busy`].
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let now = self.now;
        for (owner, st) in std::mem::take(&mut self.nodes) {
            if let Some(b) = st.board.and_then(|id| self.boards.get_mut(&id)) {
                if b.status == Status::Connected {
                    super::capability::cleanup(&st, b);
                }
                super::capability::release_from(b, &owner);
            }
        }
        for b in self.boards.values_mut() {
            if !b.closed {
                b.now = now;
                b.close();
            }
        }
        self.frame = None;
        self.settle(net, now);
    }

    fn busy(&self) -> bool {
        self.boards.values().any(|b| !b.close_done)
    }

    /// The browser's read loop takes each reply as it comes, so the next command goes out at once,
    /// not a frame later.
    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        if !self.boards.is_empty() {
            self.run_due(net, now_ms);
        }
    }

    /// Ports that opened and writes that ended since the frame.
    fn after_frame(&mut self, net: &mut dyn Net) {
        if !self.boards.is_empty() {
            self.settle(net, self.now);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        // A Board node deleted closes as on Stop: its queue runs dry first.
        let now = self.now;
        for b in self.boards.values_mut() {
            if !valid(&b.key) && !b.closed {
                b.now = now;
                b.close();
            }
        }
        self.boards.retain(|_, b| !b.close_done || valid(&b.key));
        self.ports.retain(|k, _| valid(k));
        // A capability node deleted lets go of its board (its state's dispose).
        let gone: Vec<String> = self.nodes.keys().filter(|k| !valid(k)).cloned().collect();
        for owner in gone {
            let st = self.nodes.remove(&owner).unwrap();
            if let Some(b) = st.board.and_then(|id| self.boards.get_mut(&id)) {
                if b.status == Status::Connected {
                    super::capability::cleanup(&st, b);
                }
                super::capability::release_from(b, &owner);
            }
        }
        self.settle(net, now);
    }
}

impl Conduyt {
    pub fn board(&self, id: u64) -> Option<&Board> {
        self.boards.get(&id)
    }

    pub fn board_mut(&mut self, id: u64) -> Option<&mut Board> {
        self.boards.get_mut(&id)
    }

    /// A board and the nodes' states at once.
    pub fn board_and_nodes(&mut self, id: u64) -> Option<(&mut Board, &mut Nodes)> {
        self.boards.get_mut(&id).map(|b| (b, &mut self.nodes))
    }

    /// The board a wire's value names, if it is still open.
    pub fn board_of(&self, v: &Value) -> Option<u64> {
        let Value::Opaque(s) = v else { return None };
        let id = s.strip_prefix("handle:conduyt-board#")?.parse().ok()?;
        self.boards.contains_key(&id).then_some(id)
    }

    /// `openBoard(nodeId, baudRate)`: a board for Board node `key` on `port`, connecting once the
    /// last connection to the port has closed.
    pub fn open(&mut self, key: &str, port: u64, baud: Value, now: f64) -> u64 {
        self.next_board += 1;
        let id = self.next_board;
        let after = self.boards.values().rev().find(|b| b.key == key && !b.close_done).map(|b| b.id);
        self.boards.insert(id, Board::new(id, key.to_owned(), port, baud, after, now));
        id
    }

    /// What happened between frames, played before the first CONDUYT node of a frame runs (once
    /// per frame, `frame` telling frames apart): the timers due by `now`, each at its own time,
    /// then what they set going, then each read of the port with what it set going.
    pub fn pump(&mut self, net: &mut dyn Net, now: f64, frame: (f64, f64)) {
        let key = (frame.0.to_bits(), frame.1.to_bits());
        if self.frame == Some(key) {
            return;
        }
        self.frame = Some(key);
        self.run_due(net, now);
    }

    /// The timers due by `now`, then each read of the port, each with what it set going.
    fn run_due(&mut self, net: &mut dyn Net, now: f64) {
        self.now = now;
        // Timers, earliest first (ties by when they were set).
        loop {
            let next = self
                .boards
                .values()
                .flat_map(|b| b.timers.iter().map(move |t| (t.due, t.id, b.id)))
                .filter(|(due, ..)| *due <= now)
                .min_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
            let Some((_, timer, board)) = next else { break };
            let b = self.boards.get_mut(&board).unwrap();
            let i = b.timers.iter().position(|t| t.id == timer).unwrap();
            let t = b.timers.remove(i);
            b.fire(t);
        }
        self.settle(net, now);
        let ids: Vec<u64> = self.boards.keys().copied().collect();
        for id in ids {
            let Some(ticket) = self.boards[&id].device.as_ref().filter(|d| d.reading).map(|d| d.ticket) else {
                continue;
            };
            for e in net.serial_read(ticket) {
                let b = self.boards.get_mut(&id).unwrap();
                match e {
                    SerialEvent::Data(bytes) => b.heard(&bytes),
                    // The read loop gets a new reader after any end but a fatal error (the
                    // device gone: Web Serial's `readable` is null from then on).
                    SerialEvent::End(Some((name, _))) if name == "NetworkError" => {
                        if let Some(d) = b.device.as_mut() {
                            d.connected = false;
                            d.reading = false;
                        }
                    }
                    SerialEvent::End(_) => {}
                }
                self.settle(net, now);
            }
        }
    }

    /// Run what can run (the microtasks after a node's executor, or after an event): every
    /// board, until none moves.
    pub fn settle(&mut self, net: &mut dyn Net, now: f64) {
        self.now = now;
        // Play again after Stop restarts the clock: a board still closing keeps its waits.
        for b in self.boards.values_mut() {
            if now < b.now {
                b.rebase(now);
            }
        }
        loop {
            let mut progress = false;
            let ids: Vec<u64> = self.boards.keys().copied().collect();
            for id in ids {
                let done: HashMap<u64, bool> = self.boards.iter().map(|(k, b)| (*k, b.close_done)).collect();
                let others_closed = |other: u64| done.get(&other).copied().unwrap_or(true);
                let b = self.boards.get_mut(&id).unwrap();
                b.now = now;
                progress |= b.step(net, &mut self.nodes, &others_closed);
            }
            if !progress {
                break;
            }
        }
        // A board closed and done with is forgotten.
        self.boards.retain(|_, b| !(b.close_done && b.timers.is_empty() && b.jobs.is_empty() && b.running.is_none()));
    }
}
