//! `ble-device`: src/renderer/registry/connectivity/ble-device/node.ts
//!
//! Connects to the device wired in (a [`super::device_handle`]) through its own [`Adapter`], on
//! the trigger's rising edge or once with Auto Connect, and lists the services and
//! characteristics found. The adapter reconnects a dropped link on its own.

use super::adapter::{Adapter, Change, Config, ServiceInfo};
use super::profiles::{characteristic_name, service_name};
use super::{Bluetooth, device_of};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value};

pub struct Device {
    adapter: Option<Adapter>,
    services: Vec<ServiceInfo>,
    connected: bool,
    status: String,
    error: Value,
    auto_fired: bool,
}

impl Default for Device {
    fn default() -> Self {
        Device {
            adapter: None,
            services: Vec::new(),
            connected: false,
            status: "idle".into(),
            error: Value::Null,
            auto_fired: false,
        }
    }
}

impl Device {
    /// The adapter's status listener.
    fn heard(&mut self, a: &mut Adapter) {
        let changes: Vec<Change> = std::mem::take(&mut a.changes);
        for c in changes {
            self.connected = c.status == "connected";
            self.status = c.status.into();
            self.error = c.error.map_or(Value::Null, Value::Str);
        }
    }
}

impl Node for Device {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connect = ctx.inputs.get("connect").cloned().unwrap_or(Value::Undefined);
        let disconnect = ctx.inputs.get("disconnect").cloned().unwrap_or(Value::Undefined);
        let connect_edge = ctx.rising_edge("connect", &connect);
        let disconnect_edge = ctx.rising_edge("disconnect", &disconnect);
        let auto_connect = match ctx.control("autoConnect") {
            v if v.is_nullish() => false,
            v => v.truthy(),
        };
        let auto_reconnect = match ctx.control("autoReconnect") {
            v if v.is_nullish() => true,
            v => v.truthy(),
        };
        let service_uuid = match ctx.control("serviceUUID") {
            v if v.is_nullish() => Value::from(""),
            v => v.clone(),
        };
        let input = ctx.inputs.get("device").cloned().unwrap_or(Value::Undefined);
        let now = ctx.total_time * 1000.0;

        let mut out = Outputs::new();
        let (bt, mut net, _) = ctx.shared_net::<Bluetooth>();
        if let Some(net) = net.as_deref_mut() {
            if let Some(mut a) = self.adapter.take() {
                a.tick(net, now);
                self.heard(&mut a);
                self.adapter = Some(a);
            }
        }

        // Anything else truthy on the wire isn't a device: the adapter made for it throws on
        // `device.addEventListener`, the last one disposed first.
        if input.truthy() && device_of(&input).is_none() {
            if let (Some(mut old), Some(net)) = (self.adapter.take(), net) {
                old.dispose(net);
            }
            return Err(NodeError::new("device.addEventListener is not a function"));
        }
        let (Some(id), Some(net)) = (device_of(&input), net) else {
            out.insert("services".into(), Value::array(Vec::new()));
            out.insert("characteristics".into(), Value::array(Vec::new()));
            out.insert("deviceName".into(), Value::from(""));
            out.insert("deviceId".into(), Value::from(""));
            out.insert("connected".into(), Value::Bool(false));
            out.insert("status".into(), Value::from("no device"));
            out.insert("error".into(), Value::Null);
            return Ok(out);
        };
        let id = id.to_owned();

        if self.adapter.as_ref().and_then(Adapter::device) != Some(id.as_str()) {
            if let Some(mut old) = self.adapter.take() {
                old.dispose(net);
            }
            let config = Config { service_uuid, auto_reconnect, reconnect_delay: 1000.0, max_reconnect_attempts: 5 };
            let mut a = Adapter::new(config, bt.refs());
            a.set_device(net, &id);
            self.adapter = Some(a);
            self.auto_fired = false;
            self.connected = false;
        }

        let mut a = self.adapter.take().expect("an adapter");
        if disconnect_edge && self.connected {
            a.disconnect(net);
            self.heard(&mut a);
            self.connected = false;
            self.status = "disconnected".into();
            self.services.clear();
        } else if connect_edge || (auto_connect && !self.auto_fired) {
            if auto_connect {
                self.auto_fired = true;
            }
            if a.can_connect() {
                self.status = "connecting".into();
                let connected = a.connect(net);
                self.heard(&mut a);
                match connected {
                    Ok(()) => {
                        self.connected = true;
                        self.status = "connected".into();
                        match a.discover_services(net) {
                            Ok(s) => self.services = s,
                            Err(e) => {
                                self.error = Value::Str(e);
                                self.status = "error".into();
                            }
                        }
                    }
                    Err(e) => {
                        self.error = Value::Str(e);
                        self.status = "error".into();
                    }
                }
            }
        }
        self.adapter = Some(a);

        let mut chars = Vec::new();
        for s in &self.services {
            for c in &s.characteristics {
                let mut o = Map::new();
                o.insert("uuid".into(), Value::Str(c.uuid.clone()));
                o.insert("name".into(), Value::Str(characteristic_name(&c.uuid)));
                o.insert("serviceUuid".into(), Value::Str(s.uuid.clone()));
                o.insert("serviceName".into(), Value::Str(service_name(&s.uuid)));
                o.insert("properties".into(), c.properties_value());
                chars.push(Value::object(o));
            }
        }
        out.insert("services".into(), Value::array(self.services.iter().map(ServiceInfo::value).collect()));
        out.insert("characteristics".into(), Value::array(chars));
        out.insert("deviceName".into(), Value::Str(net.ble_device_name(&id).unwrap_or_default()));
        out.insert("deviceId".into(), Value::Str(id));
        out.insert("connected".into(), Value::Bool(self.connected));
        out.insert("status".into(), Value::Str(self.status.clone()));
        out.insert("error".into(), self.error.clone());
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn latch_core::net::Net) {
        if let Some(mut a) = self.adapter.take() {
            a.dispose(net);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Device>("ble-device")];
