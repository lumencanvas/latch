//! `ble`: src/renderer/registry/connectivity/ble/node.ts
//!
//! The all-in-one node: on Connect it asks for a device with the service, connects, and starts
//! notifications on the characteristic; Send writes on change. The browser awaits each Web
//! Bluetooth call within the frame; here each is a host call that returns how it settled
//! ([`Net::ble_request`] and the rest). The device's events (a notification, the link dropping)
//! reach the node's handlers between frames, so they are played at the start of the next one.

use latch_core::net::{BleEvent, BleWrite, DomError, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::text_decode;
use latch_value::number::{js_max, js_min, js_round, to_js_string, to_number};
use latch_value::{Map, Value};

/// A link the node made: the device, its listener, and the characteristic notifying it.
struct Link {
    device: String,
    listener: Ticket,
    /// (service UUID, characteristic UUID) whose `characteristicvaluechanged` the node handles.
    notifying: Option<(String, String)>,
}

#[derive(Default)]
pub struct Ble {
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

impl Ble {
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

        let Some(net) = ctx.net().filter(|n| n.ble_supported()) else {
            let mut out = Outputs::new();
            out.insert("value".into(), Value::Null);
            out.insert("connected".into(), Value::Bool(false));
            out.insert("error".into(), Value::from("Web Bluetooth API not supported"));
            return Ok(out);
        };
        self.heard(net);

        // Turning Connect off re-arms a failed or cancelled attempt.
        if !connect {
            self.failed = false;
        }

        if connect && self.link.is_none() && service.truthy() && !self.failed {
            let mut services = Map::new();
            services.insert("services".into(), Value::array(vec![service.clone()]));
            let mut options = Map::new();
            options.insert("filters".into(), Value::array(vec![Value::object(services)]));
            let linked =
                net.ble_request(&Value::object(options)).and_then(|d| net.ble_connect(&d.id).wait(net).map(|()| d));
            match linked {
                Ok(device) => {
                    let listener = net.ble_listen(&device.id);
                    self.link = Some(Link { device: device.id.clone(), listener, notifying: None });
                    self.connected = Some(true);
                    self.device_name = Some(device.name.unwrap_or_else(|| "Unknown".into()));
                    self.error = Some(Value::Null);
                    self.last_send = None;
                    if characteristic.truthy() {
                        let set_up = net.ble_service(&device.id, &service).wait(net).and_then(|s| {
                            let (c, _) = net.ble_characteristic(&device.id, &s, &characteristic).wait(net)?;
                            net.ble_notify(&device.id, &s, &c, true).wait(net)?;
                            Ok((s, c))
                        });
                        match set_up {
                            Ok(pair) => self.link.as_mut().unwrap().notifying = Some(pair),
                            Err(e) => {
                                let what = to_js_string(&characteristic);
                                self.error = Some(Value::Str(format!("Can't read {what}: {}", message(&e))));
                            }
                        }
                    }
                }
                Err(e) => {
                    self.error = Some(Value::Str(message(&e)));
                    self.connected = Some(false);
                    self.failed = true;
                }
            }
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
            let device = link.device.clone();
            let wrote = net.ble_service(&device, &service).wait(net).and_then(|s| {
                let (c, _) = net.ble_characteristic(&device, &s, &characteristic).wait(net)?;
                net.ble_write(&device, &s, &c, bytes, BleWrite::Default).wait(net)
            });
            self.error = Some(match wrote {
                Ok(()) => Value::Null,
                Err(e) => Value::Str(format!("Write failed: {}", message(&e))),
            });
        }

        let mut out = Outputs::new();
        out.insert("value".into(), self.value.clone().unwrap_or(Value::Null));
        out.insert("text".into(), Value::Str(self.text.clone().unwrap_or_default()));
        out.insert("rawValue".into(), self.raw.clone().unwrap_or(Value::Null));
        out.insert("deviceName".into(), Value::Str(self.device_name.clone().unwrap_or_default()));
        out.insert("connected".into(), Value::Bool(self.connected.unwrap_or(false)));
        out.insert("error".into(), self.error.clone().unwrap_or(Value::Null));
        Ok(out)
    }

    /// Stop or delete (`shared.ts`): the notification handler removed and notifications stopped
    /// (its failure ignored), then the link closed.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(link) = self.link.take() {
            net.ble_unlisten(link.listener);
            if let Some((s, c)) = &link.notifying {
                let _ = net.ble_notify(&link.device, s, c, false);
            }
            net.ble_disconnect(&link.device);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Ble>("ble")];
