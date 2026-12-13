//! `ble-characteristic`: src/renderer/registry/connectivity/ble-characteristic/node.ts
//!
//! One characteristic of a device (wired in, or bound by id): notifications decoded by the
//! standard profiles, reads on a trigger or every frame, writes on a trigger.
//!
//! The TypeScript connects and reads off the frame (`.then`, not awaited): the calls go out in the
//! frame that starts them, and what they settle to reaches the node's state after that frame's
//! outputs are made. Here each runs at once and its result is applied after the outputs are
//! built ([`After`]).

use super::adapter::{Adapter, Config, ServiceInfo};
use super::{Bluetooth, device_of, profiles};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Value, json};

/// What an off-frame chain settled to, applied once the frame's outputs are made.
enum After {
    Connect(Result<Vec<ServiceInfo>, String>),
    Read(String, Result<Vec<u8>, String>),
}

pub struct Characteristic {
    adapter: Option<Adapter>,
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
    bound_attempt: Option<String>,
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
        let bound_id = text(ctx, "deviceId", "");
        let read_trigger = ctx.inputs.get("read").cloned().unwrap_or(Value::Undefined);
        let write_data = ctx.inputs.get("write").cloned().unwrap_or(Value::Undefined);
        let write_trigger = ctx.inputs.get("writeTrigger").cloned().unwrap_or(Value::Undefined);
        let uuid = text(ctx, "characteristicUUID", "");
        let data_format = text(ctx, "dataFormat", "auto");
        let notifications = flag(ctx, "enableNotifications", true);
        let continuous = flag(ctx, "continuous", false);
        let read_edge = ctx.rising_edge("read", &read_trigger);
        let write_edge = ctx.rising_edge("write", &write_trigger);
        let now_ms = ctx.total_time * 1000.0;

        let (bt, mut net, mut clock) = ctx.shared_net::<Bluetooth>();
        let mut date_now = || clock.as_deref_mut().map_or(0.0, |c| c.date_now());

        // Between frames: the device's notifications and drops.
        if let (Some(net), Some(mut a)) = (net.as_deref_mut(), self.adapter.take()) {
            a.tick(net, now_ms);
            a.changes.clear();
            for (key, bytes) in std::mem::take(&mut a.notes) {
                // A parser that throws leaves everything as it was (the browser reports it).
                if self.decoded(&key, &bytes).is_ok() {
                    self.notified = true;
                }
            }
            self.adapter = Some(a);
        }

        // Latch-and-clear.
        let notified = self.notified;
        self.notified = false;

        let Some(net) = net.filter(|n| n.ble_supported()) else {
            self.error = Value::from("Web Bluetooth needs Chrome/Edge or the desktop app");
            return Ok(self.emit("unsupported", notified));
        };

        let mut device = if input.truthy() { device_of(&input).map(str::to_owned) } else { None };
        if !input.truthy() && !bound_id.is_empty() {
            if self.bound_attempt.as_deref() != Some(bound_id.as_str()) {
                self.bound_attempt = Some(bound_id.clone());
                self.last_bind = 0.0;
                self.bound_device = None;
            }
            let now = date_now();
            if now - self.last_bind >= 2000.0 {
                self.last_bind = now;
                let found = bt.device_by_id(net, &bound_id).map(|d| d.id);
                if found != self.bound_device {
                    self.bound_device = found;
                }
            }
            device = self.bound_device.clone();
        } else if bound_id.is_empty() && self.bound_attempt.is_some() {
            self.bound_attempt = None;
            self.bound_device = None;
        }

        if !input.truthy() && device.is_none() {
            let waiting = !bound_id.is_empty();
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
            if let Some(mut old) = self.adapter.take() {
                old.dispose(net);
            }
            return Err(NodeError::new("device.addEventListener is not a function"));
        };

        if self.adapter.as_ref().and_then(Adapter::device) != Some(id.as_str()) {
            if let Some(mut old) = self.adapter.take() {
                old.dispose(net);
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
            self.adapter = Some(a);
            self.subscribed = false;
            self.subscribed_char.clear();
            self.services.clear();
            self.last_connect = 0.0;
            self.connecting = false;
            self.reading = false;
            self.last_subscribe = 0.0;
        }
        let mut a = self.adapter.take().expect("an adapter");
        let (out, after) = self.frame(
            &mut a,
            net,
            &mut date_now,
            Frame { uuid, data_format, notifications, continuous, read_edge, write_edge, write_data, notified },
        );
        self.adapter = Some(a);
        if let Some(after) = after {
            self.apply(after);
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(mut a) = self.adapter.take() {
            a.dispose(net);
        }
    }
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

impl Characteristic {
    /// The executor from "Ensure connected" on: the frame's outputs, and what an off-frame chain
    /// it started settled to.
    fn frame(
        &mut self,
        a: &mut Adapter,
        net: &mut dyn Net,
        date_now: &mut dyn FnMut() -> f64,
        f: Frame,
    ) -> (Outputs, Option<After>) {
        if !a.is_connected() || self.connecting {
            if !a.is_connected() {
                self.subscribed = false;
            }
            let now = date_now();
            let mut after = None;
            if !self.connecting && a.can_connect() && now - self.last_connect >= 2000.0 {
                self.last_connect = now;
                self.connecting = true;
                let listed = a.connect(net).and_then(|()| a.discover_services(net));
                a.changes.clear();
                after = Some(After::Connect(listed));
            }
            let status = if self.connecting { "connecting" } else { a.status() };
            return (self.emit(status, f.notified), after);
        }

        let format = if f.data_format == "auto" { "raw".to_owned() } else { f.data_format };
        // Switching characteristics unsubscribes the old one first.
        if self.subscribed && !self.subscribed_char.is_empty() && self.subscribed_char != f.uuid {
            a.unsubscribe(net, &self.subscribed_char);
            self.subscribed = false;
            self.subscribed_char.clear();
        }
        let props = if f.uuid.is_empty() { None } else { a.properties(&f.uuid) };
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
            match a.subscribe(net, &f.uuid, &format) {
                Ok(()) => {
                    self.subscribed = true;
                    self.subscribed_char = f.uuid.clone();
                    self.error = Value::Null;
                }
                Err(e) => self.error = Value::Str(format!("Couldn't start notifications: {e}")),
            }
        }

        let mut after = None;
        if (f.read_edge || f.continuous) && !f.uuid.is_empty() && !self.reading {
            self.reading = true;
            after = Some(After::Read(f.uuid.clone(), a.read_raw(net, &f.uuid)));
        }

        if f.write_edge && !f.uuid.is_empty() && !matches!(f.write_data, Value::Undefined) {
            self.error = match a.write(net, &f.uuid, &f.write_data, &format, true) {
                Ok(()) => Value::Null,
                Err(e) => Value::Str(e),
            };
        }

        self.properties = props.unwrap_or(Value::Null);
        (self.emit("connected", f.notified), after)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Characteristic>("ble-characteristic")];
