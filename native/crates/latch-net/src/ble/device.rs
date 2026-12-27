//! `ble-device`: src/renderer/registry/connectivity/ble-device/node.ts
//!
//! Connects to the device wired in (a [`super::device_handle`]) through its own [`Adapter`], on
//! the trigger's rising edge or once with Auto Connect, and lists the services and
//! characteristics found. The adapter reconnects a dropped link on its own.

use super::adapter::{self, Adapter, Change, Config, ServiceInfo, Shared, lock};
use super::profiles::{characteristic_name, service_name};
use super::task::{Held, Tasks, Wait};
use super::{Bluetooth, device_of};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value};

/// What the executor awaits.
enum Step {
    Disconnecting(Held<()>),
    Connecting(Held<Result<(), String>>),
    Discovering(Held<Result<Vec<ServiceInfo>, String>>),
}

pub struct Device {
    adapter: Option<Shared>,
    /// What it awaits, and the adapter's reconnects, which it doesn't.
    tasks: Tasks,
    step: Option<Step>,
    /// The triggers that rose while a step was awaited: acted on after it.
    connect_due: bool,
    disconnect_due: bool,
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
            tasks: Tasks::default(),
            step: None,
            connect_due: false,
            disconnect_due: false,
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
    fn heard(&mut self, a: &Shared) {
        let changes: Vec<Change> = std::mem::take(&mut lock(a).changes);
        for c in changes {
            self.connected = c.status == "connected";
            self.status = c.status.into();
            self.error = c.error.map_or(Value::Null, Value::Str);
        }
    }

    fn failed(&mut self, error: String) {
        self.error = Value::Str(error);
        self.status = "error".into();
    }

    /// What came of the step awaited, and the one it leads to; false while it's still to come.
    fn settle(&mut self, a: &Shared, net: &mut dyn Net, now: f64) -> bool {
        while let Some(step) = self.step.take() {
            match step {
                Step::Disconnecting(held) => {
                    let done = self.tasks.settle(net, now, &held);
                    self.heard(a);
                    if done == Wait::NotYet {
                        self.step = Some(Step::Disconnecting(held));
                        return false;
                    }
                    self.connected = false;
                    self.status = "disconnected".into();
                    self.services.clear();
                }
                Step::Connecting(held) => {
                    let connected = self.tasks.settle(net, now, &held);
                    self.heard(a);
                    match connected {
                        Wait::Done(Ok(())) => {
                            self.connected = true;
                            self.status = "connected".into();
                            let discover = |io| adapter::discover_services(a.clone(), io);
                            self.step = Some(Step::Discovering(self.tasks.hold(net, now, discover)));
                        }
                        Wait::Done(Err(e)) => self.failed(e),
                        Wait::Never => self.failed(NEVER.into()),
                        Wait::NotYet => {
                            self.step = Some(Step::Connecting(held));
                            return false;
                        }
                    }
                }
                Step::Discovering(held) => match self.tasks.settle(net, now, &held) {
                    Wait::Done(Ok(services)) => self.services = services,
                    Wait::Done(Err(e)) => self.failed(e),
                    Wait::Never => self.failed(NEVER.into()),
                    Wait::NotYet => {
                        self.step = Some(Step::Discovering(held));
                        return false;
                    }
                },
            }
        }
        true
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
            if let Some(a) = self.adapter.clone() {
                adapter::timers(&a, &mut self.tasks, net, now);
            }
            self.tasks.run(net, now);
            if let Some(a) = self.adapter.clone() {
                lock(&a).events(net, now);
                self.heard(&a);
            }
        }

        // Anything else truthy on the wire isn't a device: the adapter made for it throws on
        // `device.addEventListener`, the last one disposed first.
        if input.truthy() && device_of(&input).is_none() {
            if let (Some(old), Some(net)) = (self.adapter.take(), net) {
                lock(&old).dispose(net);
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

        if self.adapter.as_ref().is_none_or(|a| lock(a).device() != Some(id.as_str())) {
            if let Some(old) = self.adapter.take() {
                lock(&old).dispose(net);
            }
            let config = Config { service_uuid, auto_reconnect, reconnect_delay: 1000.0, max_reconnect_attempts: 5 };
            let mut a = Adapter::new(config, bt.refs());
            a.set_device(net, &id);
            self.adapter = Some(adapter::shared(a));
            self.auto_fired = false;
            self.connected = false;
            self.step = None;
        }

        let a = self.adapter.clone().expect("an adapter");
        self.connect_due |= connect_edge;
        self.disconnect_due |= disconnect_edge;
        if self.settle(&a, net, now) {
            let connect = std::mem::take(&mut self.connect_due);
            if std::mem::take(&mut self.disconnect_due) && self.connected {
                let b = a.clone();
                self.step = Some(Step::Disconnecting(self.tasks.hold(net, now, |io| adapter::disconnect(b, io))));
            } else if connect || (auto_connect && !self.auto_fired) {
                if auto_connect {
                    self.auto_fired = true;
                }
                if lock(&a).can_connect() {
                    self.status = "connecting".into();
                    let b = a.clone();
                    self.step = Some(Step::Connecting(self.tasks.hold(net, now, |io| adapter::connect(b, io))));
                }
            }
            self.settle(&a, net, now);
        }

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

/// What an answer the network can never give is read as.
const NEVER: &str = "Bluetooth never answered";

pub const NODES: &[Ported] = &[Ported::new::<Device>("ble-device")];
