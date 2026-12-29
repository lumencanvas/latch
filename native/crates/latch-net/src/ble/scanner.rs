//! `ble-scanner`: src/renderer/registry/connectivity/ble-scanner/node.ts
//!
//! Scans on the trigger's rising edge (the chooser), or keeps re-finding a bound device id every
//! two seconds without one. Its `device` output is a handle ([`super::device_handle`]).

use super::task::{Held, Tasks, Wait};
use super::{Bluetooth, bound_id, device_handle};
use latch_core::net::{BleDevice, DomError, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Map, Value};

/// What the executor awaits.
enum Asking {
    /// `getDeviceById(bound)`.
    Bound(Held<Option<BleDevice>>),
    /// The chooser.
    Chooser(Held<Result<Option<BleDevice>, DomError>>),
}

pub struct Scanner {
    device: Option<BleDevice>,
    tasks: Tasks,
    asking: Option<Asking>,
    /// The trigger rose while something was awaited: scanned for next.
    scan_due: bool,
    status: &'static str,
    error: Value,
    /// `boundAttemptId` and `lastBindAttempt`.
    bound: Option<Value>,
    last_bind: f64,
}

impl Default for Scanner {
    fn default() -> Self {
        Scanner {
            device: None,
            tasks: Tasks::default(),
            asking: None,
            scan_due: false,
            status: "idle",
            error: Value::Null,
            bound: None,
            last_bind: 0.0,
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

/// The chooser's `filters` and `optionalServices`.
fn wanted(filter: &str, custom: String, name_filter: String) -> (Vec<Value>, Vec<Value>) {
    let mut f = Map::new();
    let mut optional = Vec::new();
    if filter != "any" && !filter.starts_with("---") {
        let uuid = if filter == "custom" { custom } else { filter.to_owned() };
        if !uuid.is_empty() {
            f.insert("services".into(), Value::array(vec![Value::Str(uuid.clone())]));
            optional.push(Value::Str(uuid));
        }
    }
    if !name_filter.is_empty() {
        f.insert("namePrefix".into(), Value::Str(name_filter));
    }
    (if f.is_empty() { Vec::new() } else { vec![Value::object(f)] }, optional)
}

impl Scanner {
    /// What came of what's awaited; false while it's still to come.
    fn settle(&mut self, net: &mut dyn Net, now_ms: f64) -> bool {
        match self.asking.take() {
            None => {}
            Some(Asking::Bound(held)) => {
                let found = match self.tasks.settle(net, now_ms, &held) {
                    Wait::Done(found) => found,
                    Wait::Never => None,
                    Wait::NotYet => {
                        self.asking = Some(Asking::Bound(held));
                        return false;
                    }
                };
                self.status = if found.is_some() { "selected" } else { "awaiting-pairing" };
                self.error = Value::Null;
                if found.as_ref().map(|d| &d.id) != self.device.as_ref().map(|d| &d.id) {
                    self.device = found;
                }
            }
            Some(Asking::Chooser(held)) => match self.tasks.settle(net, now_ms, &held) {
                Wait::Done(Ok(Some(d))) => {
                    self.device = Some(d);
                    self.status = "selected";
                }
                Wait::Done(Ok(None)) | Wait::Never => self.status = "cancelled",
                Wait::Done(Err(e)) => {
                    self.error = Value::Str(e.message);
                    self.status = "error";
                }
                Wait::NotYet => {
                    self.asking = Some(Asking::Chooser(held));
                    return false;
                }
            },
        }
        true
    }
}

impl Node for Scanner {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        let scan_edge = ctx.rising_edge("trigger", &trigger);
        let filter = text(ctx, "serviceFilter", "any");
        let custom = text(ctx, "customServiceUUID", "");
        let name_filter = text(ctx, "nameFilter", "");
        let bound_id = bound_id(ctx);
        let now_ms = ctx.total_time * 1000.0;

        let mut out = Outputs::new();
        let (bt, net, clock) = ctx.shared_net::<Bluetooth>();
        let Some(net) = net.filter(|n| n.ble_supported()) else {
            out.insert("device".into(), Value::Null);
            out.insert("deviceName".into(), Value::from(""));
            out.insert("deviceId".into(), Value::from(""));
            out.insert("scanning".into(), Value::Bool(false));
            out.insert("status".into(), Value::from("unsupported"));
            out.insert("error".into(), Value::from("Web Bluetooth API not supported"));
            return Ok(out);
        };

        self.tasks.run(net, now_ms);
        self.scan_due |= scan_edge && !matches!(self.asking, Some(Asking::Chooser(_)));
        if bound_id.truthy() {
            // Another device than the one looked for: what comes of that look is not for it.
            if self.bound.as_ref() != Some(&bound_id) {
                self.bound = Some(bound_id.clone());
                self.last_bind = 0.0;
                self.device = None;
                self.asking.take_if(|a| matches!(a, Asking::Bound(_)));
            }
            if self.asking.is_none() {
                let now = clock.map_or(0.0, |c| c.date_now());
                if now - self.last_bind >= 2000.0 {
                    self.last_bind = now;
                    let find = |io| bt.devices().find(io, bound_id);
                    self.asking = Some(Asking::Bound(self.tasks.hold(net, now_ms, find)));
                }
            }
        } else if self.bound.is_some() {
            self.bound = None;
            self.asking.take_if(|a| matches!(a, Asking::Bound(_)));
        }

        let mut settled = self.settle(net, now_ms);
        if settled && std::mem::take(&mut self.scan_due) {
            self.status = "scanning";
            self.error = Value::Null;
            let (filters, optional) = wanted(&filter, custom, name_filter);
            let accept_all = filters.is_empty();
            let scan = |io| bt.devices().scan(io, filters, optional, accept_all);
            self.asking = Some(Asking::Chooser(self.tasks.hold(net, now_ms, scan)));
            settled = self.settle(net, now_ms);
        }
        let scanning = !settled && matches!(self.asking, Some(Asking::Chooser(_)));

        let d = self.device.as_ref();
        out.insert("device".into(), d.map_or(Value::Null, device_handle));
        out.insert("deviceName".into(), Value::Str(d.and_then(|d| d.name.clone()).unwrap_or_default()));
        out.insert("deviceId".into(), Value::Str(d.map(|d| d.id.clone()).unwrap_or_default()));
        out.insert("scanning".into(), Value::Bool(scanning));
        out.insert("status".into(), Value::from(self.status));
        out.insert("error".into(), self.error.clone());
        Ok(out)
    }

    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.tasks.run(net, now_ms);
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.tasks.linger(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Scanner>("ble-scanner")];
