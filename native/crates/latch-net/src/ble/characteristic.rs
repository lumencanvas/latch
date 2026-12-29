//! `ble-characteristic`: src/renderer/registry/connectivity/ble-characteristic/node.ts
//!
//! One characteristic of a device (wired in, or bound by id): notifications decoded by the
//! standard profiles, reads on a trigger or every frame, writes on a trigger.
//!
//! The TypeScript connects and reads off the frame (`.then`, not awaited): the calls go out in the
//! frame that starts them, and what they settle to reaches the node's state once they settle:
//! after that frame's outputs are made when the answers come at once, else at the start of the
//! frame they land in. Here each is a chain whose end goes to the node's inbox ([`After`]),
//! applied at those two points, and after an awaited call for a chain whose answer landed while
//! the frame held.
//! Looking the bound device up, subscribing and writing are awaited ([`Step`]): they hold the frame, or,
//! where it can't be held, the rest of it is kept for the node's next run.

use super::adapter::{self, Adapter, Config, ServiceInfo, Shared, lock};
use super::task::{Held, Tasks, Wait};
use super::{Bluetooth, bound_id, device_of, profiles};
use latch_core::net::{BleDevice, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Value, json};
use std::sync::{Arc, Mutex, PoisonError};

/// What an off-frame chain settled to, applied once the frame's outputs are made.
enum After {
    Connect(Result<Vec<ServiceInfo>, String>),
    Read(String, Result<Vec<u8>, String>),
}

/// Chains' ends, each with the adapter it ran on (the TypeScript's `live()`: one for an adapter
/// since replaced changes nothing).
type Inbox = Arc<Mutex<Vec<(Shared, After)>>>;

pub struct Characteristic {
    adapter: Option<Shared>,
    tasks: Tasks,
    step: Option<Step>,
    /// The frame `step` keeps waiting.
    kept: Option<Frame>,
    inbox: Inbox,
    subscribed: bool,
    subscribed_char: String,
    value: Value,
    raw: Value,
    text: String,
    formatted: String,
    notified: bool,
    properties: Value,
    error: Value,
    services: Vec<ServiceInfo>,
    bound_device: Option<String>,
    bound_attempt: Option<Value>,
    last_bind: f64,
    last_connect: f64,
    connecting: bool,
    reading: bool,
    last_subscribe: f64,
}

impl Default for Characteristic {
    fn default() -> Self {
        Characteristic {
            adapter: None,
            tasks: Tasks::default(),
            step: None,
            kept: None,
            inbox: Inbox::default(),
            subscribed: false,
            subscribed_char: String::new(),
            value: Value::Null,
            raw: Value::Null,
            text: String::new(),
            formatted: String::new(),
            notified: false,
            properties: Value::Null,
            error: Value::Null,
            services: Vec::new(),
            bound_device: None,
            bound_attempt: None,
            last_bind: 0.0,
            last_connect: 0.0,
            connecting: false,
            reading: false,
            last_subscribe: 0.0,
        }
    }
}

/// A control as the TypeScript reads it (`?? default`), as a string.
fn text(ctx: &Ctx<'_>, id: &str, default: &str) -> String {
    match ctx.control(id) {
        v if v.is_nullish() => default.to_owned(),
        v => to_js_string(v),
    }
}

fn flag(ctx: &Ctx<'_>, id: &str, default: bool) -> bool {
    match ctx.control(id) {
        v if v.is_nullish() => default,
        v => v.truthy(),
    }
}

impl Characteristic {
    /// A value read or notified, decoded by its profile. `Err`: the parser threw.
    fn decoded(&mut self, uuid: &str, bytes: &[u8]) -> Result<(), String> {
        let (value, formatted) = profiles::parse(uuid, bytes)?;
        self.text = match &value {
            Value::Str(s) => s.clone(),
            v => json::stringify(v).unwrap_or_default(),
        };
        self.value = value;
        self.raw = Value::bytes(bytes.to_vec());
        self.formatted = formatted;
        Ok(())
    }

    fn apply(&mut self, after: After) {
        match after {
            After::Connect(listed) => {
                match listed {
                    Ok(s) => {
                        self.services = s;
                        self.error = Value::Null;
                    }
                    Err(e) => self.error = Value::Str(e),
                }
                self.connecting = false;
            }
            After::Read(uuid, read) => {
                match read.and_then(|bytes| self.decoded(&uuid, &bytes)) {
                    Ok(()) => self.error = Value::Null,
                    Err(e) => self.error = Value::Str(e),
                }
                self.reading = false;
            }
        }
    }

    /// What chains ended with, for this adapter.
    fn take_inbox(&mut self) {
        self.take_inbox_since(0);
    }

    /// How far the inbox has filled.
    fn inbox_mark(&self) -> usize {
        self.inbox.lock().unwrap_or_else(PoisonError::into_inner).len()
    }

    /// What chains ended with since `mark`. What ended before it stays: a chain that settled at
    /// once, in this frame, reaches the node only after the executor returns.
    fn take_inbox_since(&mut self, mark: usize) {
        let done = self.inbox.lock().unwrap_or_else(PoisonError::into_inner).split_off(mark);
        for (a, after) in done {
            if self.adapter.as_ref().is_some_and(|b| Arc::ptr_eq(&a, b)) {
                self.apply(after);
            }
        }
    }

    fn emit(&self, status: &str, notified: bool) -> Outputs {
        let mut out = Outputs::new();
        let formatted = Value::Str(self.formatted.clone());
        out.insert("value".into(), self.value.clone());
        out.insert("rawValue".into(), self.raw.clone());
        out.insert("text".into(), Value::Str(self.text.clone()));
        out.insert("formatted".into(), formatted.clone());
        out.insert("notified".into(), Value::Bool(notified));
        out.insert("properties".into(), self.properties.clone());
        out.insert("error".into(), self.error.clone());
        out.insert("_services".into(), Value::array(self.services.iter().map(ServiceInfo::value).collect()));
        out.insert("_status".into(), Value::from(status));
        out.insert("_formatted".into(), formatted);
        out.insert("_notified".into(), Value::Bool(notified));
        out.insert("_error".into(), self.error.clone());
        out
    }
}

impl Node for Characteristic {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = ctx.inputs.get("device").cloned().unwrap_or(Value::Undefined);
        let bound_id = bound_id(ctx);
        let read_trigger = ctx.inputs.get("read").cloned().unwrap_or(Value::Undefined);
        let write_data = ctx.inputs.get("write").cloned().unwrap_or(Value::Undefined);
        let write_trigger = ctx.inputs.get("writeTrigger").cloned().unwrap_or(Value::Undefined);
        let uuid = text(ctx, "characteristicUUID", "");
        let data_format = text(ctx, "dataFormat", "auto");
        let notifications = flag(ctx, "enableNotifications", true);
        let continuous = flag(ctx, "continuous", false);
        let read_edge = ctx.take_press("read") | ctx.rising_edge("read", &read_trigger);
        let write_edge = ctx.rising_edge("write", &write_trigger);
        let now_ms = ctx.total_time * 1000.0;

        let (bt, mut net, mut clock) = ctx.shared_net::<Bluetooth>();
        let mut date_now = || clock.as_deref_mut().map_or(0.0, |c| c.date_now());

        // Between frames: the device's notifications and drops.
        if let Some(net) = net.as_deref_mut() {
            if let Some(a) = self.adapter.clone() {
                adapter::timers(&a, &mut self.tasks, net, now_ms);
            }
            self.tasks.run(net, now_ms);
            self.take_inbox();
            if let Some(a) = self.adapter.clone() {
                let notes = {
                    let mut ad = lock(&a);
                    ad.events(net, now_ms);
                    ad.changes.clear();
                    std::mem::take(&mut ad.notes)
                };
                for (key, bytes) in notes {
                    // A parser that throws leaves everything as it was (the browser reports it).
                    if self.decoded(&key, &bytes).is_ok() {
                        self.notified = true;
                    }
                }
            }
        }

        // Latch-and-clear.
        let notified = self.notified;
        self.notified = false;

        let mut f = Frame { uuid, data_format, notifications, continuous, read_edge, write_edge, write_data, notified };
        if let Some(kept) = self.kept.take() {
            f.join(kept);
        }
        let notified = f.notified;

        let Some(net) = net.filter(|n| n.ble_supported()) else {
            self.error = Value::from("Web Bluetooth needs Chrome/Edge or the desktop app");
            return Ok(self.emit("unsupported", notified));
        };

        let mut device = if input.truthy() { device_of(&input).map(str::to_owned) } else { None };
        if !input.truthy() && bound_id.truthy() {
            if self.bound_attempt.as_ref() != Some(&bound_id) {
                self.bound_attempt = Some(bound_id.clone());
                self.last_bind = 0.0;
                self.bound_device = None;
                self.step.take_if(|s| matches!(s, Step::Binding(_)));
            }
            if self.step.is_none() {
                let now = date_now();
                if now - self.last_bind >= 2000.0 {
                    self.last_bind = now;
                    let find = |io| bt.devices().find(io, bound_id.clone());
                    self.step = Some(Step::Binding(self.tasks.hold(net, now_ms, find)));
                }
            }
            if matches!(self.step, Some(Step::Binding(_))) && !self.settle(net, now_ms) {
                self.kept = Some(f);
                return Ok(self.emit("awaiting-pairing", false));
            }
            device = self.bound_device.clone();
        } else if !bound_id.truthy() && self.bound_attempt.is_some() {
            self.bound_attempt = None;
            self.bound_device = None;
            self.step.take_if(|s| matches!(s, Step::Binding(_)));
        }

        if !input.truthy() && device.is_none() {
            let waiting = bound_id.truthy();
            self.error = Value::from(if waiting {
                "Waiting for the paired device… (is it on & in range?)"
            } else {
                "No device — click \"Pair device…\" or wire a BLE Scanner/Device"
            });
            return Ok(self.emit(if waiting { "awaiting-pairing" } else { "no device" }, notified));
        }
        // Anything else truthy on the wire isn't a device: the adapter made for it throws on
        // `device.addEventListener`, the last one disposed first.
        let Some(id) = device else {
            if let Some(old) = self.adapter.take() {
                lock(&old).dispose(net);
            }
            return Err(NodeError::new("device.addEventListener is not a function"));
        };

        if self.adapter.as_ref().is_none_or(|a| lock(a).device() != Some(id.as_str())) {
            if let Some(old) = self.adapter.take() {
                lock(&old).dispose(net);
            }
            // autoReconnect off: the throttled connect below owns reconnecting, and rediscovers.
            let config = Config {
                service_uuid: Value::from(""),
                auto_reconnect: false,
                reconnect_delay: 2000.0,
                max_reconnect_attempts: 0,
            };
            let mut a = Adapter::new(config, bt.refs());
            a.set_device(net, &id);
            self.adapter = Some(adapter::shared(a));
            self.subscribed = false;
            self.subscribed_char.clear();
            self.services.clear();
            self.last_connect = 0.0;
            self.connecting = false;
            self.reading = false;
            self.last_subscribe = 0.0;
            self.step = None;
        }
        let a = self.adapter.clone().expect("an adapter");
        let out = self.frame(&a, net, now_ms, &mut date_now, f);
        // What settled at once lands after the outputs: the browser runs it after the executor.
        self.take_inbox();
        Ok(out)
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        if let Some(a) = self.adapter.clone() {
            adapter::timers(&a, &mut self.tasks, net, now_ms);
        }
        self.tasks.run(net, now_ms);
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(a) = self.adapter.take() {
            lock(&a).dispose(net);
        }
        self.tasks.linger(net);
    }
}

/// What the executor awaits.
enum Step {
    /// `getDeviceById(bound)`.
    Binding(Held<Option<BleDevice>>),
    /// Notifications on the characteristic with this UUID.
    Subscribing(Held<Result<(), String>>, String),
    Writing(Held<Result<(), String>>),
}

/// What a connected frame works from.
struct Frame {
    uuid: String,
    data_format: String,
    notifications: bool,
    continuous: bool,
    read_edge: bool,
    write_edge: bool,
    write_data: Value,
    notified: bool,
}

impl Frame {
    fn format(&self) -> String {
        if self.data_format == "auto" { "raw".into() } else { self.data_format.clone() }
    }

    /// The frame a step kept waiting: what it had yet to do is this one's too.
    fn join(&mut self, kept: Frame) {
        if kept.write_edge && !self.write_edge {
            self.write_data = kept.write_data;
        }
        self.write_edge |= kept.write_edge;
        self.read_edge |= kept.read_edge;
        self.notified |= kept.notified;
    }
}

impl Characteristic {
    /// What came of the step awaited; false while it's still to come. What landed while a frame
    /// was held for it went on meanwhile, and is taken here.
    fn settle(&mut self, net: &mut dyn Net, now_ms: f64) -> bool {
        let mark = self.inbox_mark();
        match self.step.take() {
            None => return true,
            Some(Step::Binding(held)) => match self.tasks.settle(net, now_ms, &held) {
                Wait::Done(found) => self.bound_device = found.map(|d| d.id),
                Wait::Never => self.bound_device = None,
                Wait::NotYet => {
                    self.step = Some(Step::Binding(held));
                    return false;
                }
            },
            Some(Step::Subscribing(held, uuid)) => {
                let subscribed = match self.tasks.settle(net, now_ms, &held) {
                    Wait::Done(r) => r,
                    Wait::Never => Err(NEVER.into()),
                    Wait::NotYet => {
                        self.step = Some(Step::Subscribing(held, uuid));
                        return false;
                    }
                };
                self.take_inbox_since(mark);
                match subscribed {
                    Ok(()) => {
                        self.subscribed = true;
                        self.subscribed_char = uuid;
                        self.error = Value::Null;
                    }
                    Err(e) => self.error = Value::Str(format!("Couldn't start notifications: {e}")),
                }
            }
            Some(Step::Writing(held)) => {
                let wrote = match self.tasks.settle(net, now_ms, &held) {
                    Wait::Done(r) => r,
                    Wait::Never => Err(NEVER.into()),
                    Wait::NotYet => {
                        self.step = Some(Step::Writing(held));
                        return false;
                    }
                };
                self.take_inbox_since(mark);
                self.error = match wrote {
                    Ok(()) => Value::Null,
                    Err(e) => Value::Str(e),
                };
            }
        }
        true
    }

    /// The executor from "Ensure connected" on: the frame's outputs. The chains it starts end in
    /// the inbox.
    fn frame(
        &mut self,
        a: &Shared,
        net: &mut dyn Net,
        now_ms: f64,
        date_now: &mut dyn FnMut() -> f64,
        mut f: Frame,
    ) -> Outputs {
        // A frame kept waiting goes on from what it waited for.
        if self.step.is_none() {
            let connected = lock(a).is_connected();
            if !connected || self.connecting {
                if !connected {
                    self.subscribed = false;
                }
                self.connect(a, net, now_ms, date_now());
                let status = if self.connecting { "connecting" } else { lock(a).status() };
                return self.emit(status, f.notified);
            }
            self.subscribe(a, net, now_ms, date_now, &f);
        }
        if !self.settle(net, now_ms) {
            return self.keep(f);
        }

        if (std::mem::take(&mut f.read_edge) || f.continuous) && !f.uuid.is_empty() && !self.reading {
            self.reading = true;
            let (b, inbox, uuid) = (a.clone(), self.inbox.clone(), f.uuid.clone());
            self.tasks.spawn(net, now_ms, move |io| async move {
                let read = adapter::read_raw(b.clone(), io, uuid.clone()).await;
                inbox.lock().unwrap_or_else(PoisonError::into_inner).push((b, After::Read(uuid, read)));
            });
        }

        if std::mem::take(&mut f.write_edge) && !f.uuid.is_empty() && !matches!(f.write_data, Value::Undefined) {
            let (b, uuid, data, format) = (a.clone(), f.uuid.clone(), f.write_data.clone(), f.format());
            let write = |io| adapter::write(b, io, uuid, data, format, true);
            self.step = Some(Step::Writing(self.tasks.hold(net, now_ms, write)));
            if !self.settle(net, now_ms) {
                return self.keep(f);
            }
        }

        self.properties = if f.uuid.is_empty() { None } else { lock(a).properties(&f.uuid) }.unwrap_or(Value::Null);
        self.emit("connected", f.notified)
    }

    /// The rest of the frame waits for the step.
    fn keep(&mut self, f: Frame) -> Outputs {
        self.kept = Some(f);
        self.emit("connected", false)
    }

    /// Connect, at most every two seconds; what comes of it goes to the inbox.
    fn connect(&mut self, a: &Shared, net: &mut dyn Net, now_ms: f64, now: f64) {
        if self.connecting || !lock(a).can_connect() || now - self.last_connect < 2000.0 {
            return;
        }
        self.last_connect = now;
        self.connecting = true;
        let (b, inbox) = (a.clone(), self.inbox.clone());
        self.tasks.spawn(net, now_ms, move |io| async move {
            let listed = match adapter::connect(b.clone(), io.clone()).await {
                Ok(()) => adapter::discover_services(b.clone(), io).await,
                Err(e) => Err(e),
            };
            inbox.lock().unwrap_or_else(PoisonError::into_inner).push((b, After::Connect(listed)));
        });
        lock(a).changes.clear();
    }

    /// Start notifications if they're wanted and off, at most every two seconds. Switching
    /// characteristics unsubscribes the old one first.
    fn subscribe(&mut self, a: &Shared, net: &mut dyn Net, now_ms: f64, date_now: &mut dyn FnMut() -> f64, f: &Frame) {
        if self.subscribed && !self.subscribed_char.is_empty() && self.subscribed_char != f.uuid {
            lock(a).unsubscribe(net, &self.subscribed_char);
            self.subscribed = false;
            self.subscribed_char.clear();
        }
        let props = if f.uuid.is_empty() { None } else { lock(a).properties(&f.uuid) };
        let can_notify = props.as_ref().is_none_or(|p| {
            let has = |k: &str| latch_value::object::get(p, k).truthy();
            has("notify") || has("indicate")
        });
        let now = date_now();
        if f.notifications
            && !f.uuid.is_empty()
            && can_notify
            && !self.subscribed
            && now - self.last_subscribe >= 2000.0
        {
            self.last_subscribe = now;
            let (b, uuid, format) = (a.clone(), f.uuid.clone(), f.format());
            let held = self.tasks.hold(net, now_ms, |io| adapter::subscribe(b, io, uuid, format));
            self.step = Some(Step::Subscribing(held, f.uuid.clone()));
        }
    }
}

/// What an answer the network can never give is read as.
const NEVER: &str = "Bluetooth never answered";

pub const NODES: &[Ported] = &[Ported::new::<Characteristic>("ble-characteristic")];
