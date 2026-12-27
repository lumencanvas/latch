//! `ble`: src/renderer/registry/connectivity/ble/node.ts
//!
//! The all-in-one node: on Connect it asks for a device with the service, connects, and starts
//! notifications on the characteristic; Send writes on change. The executor awaits each of the
//! three within the frame ([`super::task`]). The device's events (a notification, the link
//! dropping) reach the node's handlers between frames, so they are played at the start of the next
//! one.

use super::task::{Held, Io, Tasks, Wait};
use latch_core::net::{BleDevice, BleEvent, BleWrite, DomError, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::text_decode;
use latch_value::number::{js_max, js_min, js_round, to_js_string, to_number};
use latch_value::{Map, Value};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

/// A link the node made: the device, its listener, and the characteristic notifying it.
struct Link {
    device: String,
    listener: Ticket,
    /// (service UUID, characteristic UUID) whose `characteristicvaluechanged` the node handles.
    notifying: Option<(String, String)>,
}

/// What the executor awaits.
enum Step {
    /// The chooser, then the link to the device chosen.
    Connecting(Held<Result<BleDevice, DomError>>),
    /// Notifications started on the characteristic with this name.
    Subscribing(Held<Result<(String, String), DomError>>, String),
    /// Send's value written.
    Sending(Held<Result<(), DomError>>),
}

#[derive(Default)]
pub struct Ble {
    tasks: Tasks,
    step: Option<Step>,
    gone: Arc<AtomicBool>,
    link: Option<Link>,
    /// `connectFailed`: one attempt per Connect toggle.
    failed: bool,
    /// `lastSend`: the payload last sent, as its bytes joined with commas.
    last_send: Option<String>,
    // The cached outputs (`setCached`), unset until first set.
    value: Option<Value>,
    text: Option<String>,
    raw: Option<Value>,
    device_name: Option<String>,
    connected: Option<bool>,
    error: Option<Value>,
}

/// `byte(n)`: `Math.max(0, Math.min(255, Math.round(Number(n) || 0)))`.
fn byte(n: &Value) -> u8 {
    let x = to_number(n);
    let x = if x.is_nan() || x == 0.0 { 0.0 } else { x };
    js_max(0.0, js_min(255.0, js_round(x))) as u8
}

/// `toBytes`: what Send's value goes out as, or `None` for nothing to send.
fn to_bytes(v: &Value) -> Option<Vec<u8>> {
    match v {
        Value::Str(s) => (!s.is_empty()).then(|| s.as_bytes().to_vec()),
        Value::Bytes(b) => Some(b.to_vec()),
        Value::Num(n) => n.is_finite().then(|| vec![byte(v)]),
        Value::Bool(b) => Some(vec![u8::from(*b)]),
        Value::Array(items) if !items.is_empty() && items.iter().all(|n| matches!(n, Value::Num(_))) => {
            Some(items.iter().map(byte).collect())
        }
        _ => None,
    }
}

/// `error instanceof Error ? error.message : String(error)`.
fn message(e: &DomError) -> String {
    e.message.clone()
}

/// `requestDevice({ filters: [{ services: [service] }] })`, then `gatt.connect()`.
/// `gone`: the node left meanwhile, so the link has nobody to close it.
async fn open(io: Io, service: Value, gone: Arc<AtomicBool>) -> Result<BleDevice, DomError> {
    let mut services = Map::new();
    services.insert("services".into(), Value::array(vec![service]));
    let mut options = Map::new();
    options.insert("filters".into(), Value::array(vec![Value::object(services)]));
    let device = io.gatt(move |net| net.ble_request(&Value::object(options))).await?;
    let id = device.id.clone();
    io.gatt(move |net| net.ble_connect(&id)).await?;
    if gone.load(Relaxed) {
        let id = device.id.clone();
        io.net(move |net| net.ble_disconnect(&id)).await;
    }
    Ok(device)
}

/// The characteristic with this name in the service with that one: their UUIDs.
async fn find(io: &Io, device: String, service: Value, name: Value) -> Result<(String, String), DomError> {
    let d = device.clone();
    let service = io.gatt(move |net| net.ble_service(&d, &service)).await?;
    let s = service.clone();
    let (characteristic, _) = io.gatt(move |net| net.ble_characteristic(&device, &s, &name)).await?;
    Ok((service, characteristic))
}

async fn subscribe(io: Io, device: String, service: Value, name: Value) -> Result<(String, String), DomError> {
    let (s, c) = find(&io, device.clone(), service, name).await?;
    let on = (s.clone(), c.clone());
    io.gatt(move |net| net.ble_notify(&device, &s, &c, true)).await?;
    Ok(on)
}

async fn write(io: Io, device: String, service: Value, name: Value, bytes: Vec<u8>) -> Result<(), DomError> {
    let (s, c) = find(&io, device.clone(), service, name).await?;
    io.gatt(move |net| net.ble_write(&device, &s, &c, &bytes, BleWrite::Default)).await
}

/// What a wait on an answer that never comes is read as.
fn gone<T>() -> Result<T, DomError> {
    Err(DomError::new("NetworkError", "GATT Server is disconnected."))
}

impl Ble {
    /// What came of the step awaited, and the one it leads to; false while it's still to come.
    fn settle(&mut self, net: &mut dyn Net, now: f64, service: &Value, characteristic: &Value) -> bool {
        while let Some(step) = self.step.take() {
            match step {
                Step::Connecting(held) => {
                    let linked = match self.tasks.settle(net, now, &held) {
                        Wait::Done(linked) => linked,
                        Wait::Never => gone(),
                        Wait::NotYet => {
                            self.step = Some(Step::Connecting(held));
                            return false;
                        }
                    };
                    match linked {
                        Ok(device) => {
                            let listener = net.ble_listen(&device.id);
                            self.link = Some(Link { device: device.id.clone(), listener, notifying: None });
                            self.connected = Some(true);
                            self.device_name = Some(device.name.unwrap_or_else(|| "Unknown".into()));
                            self.error = Some(Value::Null);
                            self.last_send = None;
                            if characteristic.truthy() {
                                let (s, c) = (service.clone(), characteristic.clone());
                                let held = self.tasks.hold(net, now, |io| subscribe(io, device.id, s, c));
                                self.step = Some(Step::Subscribing(held, to_js_string(characteristic)));
                            }
                        }
                        Err(e) => {
                            self.error = Some(Value::Str(message(&e)));
                            self.connected = Some(false);
                            self.failed = true;
                        }
                    }
                }
                Step::Subscribing(held, name) => {
                    let set_up = match self.tasks.settle(net, now, &held) {
                        Wait::Done(set_up) => set_up,
                        Wait::Never => gone(),
                        Wait::NotYet => {
                            self.step = Some(Step::Subscribing(held, name));
                            return false;
                        }
                    };
                    match (set_up, &mut self.link) {
                        (Ok(pair), Some(link)) => link.notifying = Some(pair),
                        // The link dropped meanwhile, which says so itself.
                        (Ok(_), None) => {}
                        (Err(e), _) => self.error = Some(Value::Str(format!("Can't read {name}: {}", message(&e)))),
                    }
                }
                Step::Sending(held) => {
                    let wrote = match self.tasks.settle(net, now, &held) {
                        Wait::Done(wrote) => wrote,
                        Wait::Never => gone(),
                        Wait::NotYet => {
                            self.step = Some(Step::Sending(held));
                            return false;
                        }
                    };
                    self.error = Some(match wrote {
                        Ok(()) => Value::Null,
                        Err(e) => Value::Str(format!("Write failed: {}", message(&e))),
                    });
                }
            }
        }
        true
    }

    fn outputs(&self) -> Outputs {
        let mut out = Outputs::new();
        out.insert("value".into(), self.value.clone().unwrap_or(Value::Null));
        out.insert("text".into(), Value::Str(self.text.clone().unwrap_or_default()));
        out.insert("rawValue".into(), self.raw.clone().unwrap_or(Value::Null));
        out.insert("deviceName".into(), Value::Str(self.device_name.clone().unwrap_or_default()));
        out.insert("connected".into(), Value::Bool(self.connected.unwrap_or(false)));
        out.insert("error".into(), self.error.clone().unwrap_or(Value::Null));
        out
    }

    /// The device's events since the last frame, as its handlers would have taken them.
    fn heard(&mut self, net: &mut dyn Net) {
        let Some(link) = &self.link else { return };
        let (listener, notifying) = (link.listener, link.notifying.clone());
        for e in net.ble_heard(listener) {
            match e {
                BleEvent::Notify { characteristic, bytes } => {
                    if notifying.as_ref().is_none_or(|(_, c)| *c != characteristic) {
                        continue;
                    }
                    if bytes.len() >= 4 {
                        let f = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                        self.value = Some(Value::Num(f64::from(f)));
                    } else if !bytes.is_empty() {
                        self.value = Some(Value::Num(f64::from(bytes[0])));
                    }
                    self.text = Some(text_decode(&bytes));
                    self.raw = Some(Value::bytes(bytes));
                }
                // `onDrop`: the entry goes; Connect must go off and on to pair again.
                BleEvent::Drop => {
                    net.ble_unlisten(listener);
                    self.link = None;
                    self.connected = Some(false);
                    self.error = Some(Value::from("Device disconnected"));
                    self.failed = true;
                    return;
                }
            }
        }
    }
}

impl Node for Ble {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let or_empty = |v: &Value| if v.is_nullish() { Value::from("") } else { v.clone() };
        let service = or_empty(ctx.control("serviceUUID"));
        let characteristic = or_empty(ctx.control("characteristicUUID"));
        let connect = ctx.control("connect").truthy();
        let send = ctx.inputs.get("send").cloned().unwrap_or(Value::Undefined);
        let now = ctx.total_time * 1000.0;

        let Some(net) = ctx.net().filter(|n| n.ble_supported()) else {
            let mut out = Outputs::new();
            out.insert("value".into(), Value::Null);
            out.insert("connected".into(), Value::Bool(false));
            out.insert("error".into(), Value::from("Web Bluetooth API not supported"));
            return Ok(out);
        };
        self.tasks.run(net, now);
        self.heard(net);

        // Turning Connect off re-arms a failed or cancelled attempt.
        if !connect {
            self.failed = false;
        }

        if connect && self.link.is_none() && self.step.is_none() && service.truthy() && !self.failed {
            let (s, gone) = (service.clone(), self.gone.clone());
            self.step = Some(Step::Connecting(self.tasks.hold(net, now, |io| open(io, s, gone))));
        }
        if !self.settle(net, now, &service, &characteristic) {
            return Ok(self.outputs());
        }

        // Disconnect: the listeners go first, so the drop it causes is not heard.
        if !connect && let Some(link) = self.link.take() {
            net.ble_unlisten(link.listener);
            net.ble_disconnect(&link.device);
            self.connected = Some(false);
            self.last_send = None;
        }

        // Send on change; one attempt per value; an empty value re-arms it.
        let payload = to_bytes(&send);
        let sig = payload.as_ref().map(|p| p.iter().map(u8::to_string).collect::<Vec<_>>().join(","));
        if payload.is_none() {
            self.last_send = None;
        }
        if let (Some(link), Some(bytes), Some(sig)) = (&self.link, &payload, sig)
            && characteristic.truthy()
            && self.last_send.as_deref() != Some(sig.as_str())
        {
            self.last_send = Some(sig);
            let (device, s, c, bytes) = (link.device.clone(), service.clone(), characteristic.clone(), bytes.clone());
            self.step = Some(Step::Sending(self.tasks.hold(net, now, |io| write(io, device, s, c, bytes))));
            self.settle(net, now, &service, &characteristic);
        }
        Ok(self.outputs())
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.tasks.run(net, now_ms);
    }

    /// Stop or delete (`shared.ts`): the notification handler removed and notifications stopped
    /// (its failure ignored), then the link closed.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(link) = self.link.take() {
            net.ble_unlisten(link.listener);
            if let Some((s, c)) = &link.notifying {
                net.ble_notify(&link.device, s, c, false).ignore(net);
            }
            net.ble_disconnect(&link.device);
        }
        self.gone.store(true, Relaxed);
        self.tasks.linger(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Ble>("ble")];
