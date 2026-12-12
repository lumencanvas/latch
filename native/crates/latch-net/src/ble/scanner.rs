//! `ble-scanner`: src/renderer/registry/connectivity/ble-scanner/node.ts
//!
//! Scans on the trigger's rising edge (the chooser), or keeps re-finding a bound device id every
//! two seconds without one. Its `device` output is a handle ([`super::device_handle`]).

use super::{Bluetooth, device_handle};
use latch_core::net::BleDevice;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

pub struct Scanner {
    device: Option<BleDevice>,
    status: &'static str,
    error: Value,
    /// `boundAttemptId` and `lastBindAttempt`.
    bound: Option<String>,
    last_bind: f64,
}

impl Default for Scanner {
    fn default() -> Self {
        Scanner { device: None, status: "idle", error: Value::Null, bound: None, last_bind: 0.0 }
    }
}

/// A control as the TypeScript reads it (`?? default`), as a string.
fn text(ctx: &Ctx<'_>, id: &str, default: &str) -> String {
    match ctx.control(id) {
        v if v.is_nullish() => default.to_owned(),
        v => to_js_string(v),
    }
}

impl Node for Scanner {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        let scan_edge = ctx.rising_edge("trigger", &trigger);
        let filter = text(ctx, "serviceFilter", "any");
        let custom = text(ctx, "customServiceUUID", "");
        let name_filter = text(ctx, "nameFilter", "");
        let bound_id = text(ctx, "deviceId", "");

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

        if !bound_id.is_empty() {
            if self.bound.as_deref() != Some(bound_id.as_str()) {
                self.bound = Some(bound_id.clone());
                self.last_bind = 0.0;
                self.device = None;
            }
            let now = clock.map_or(0.0, |c| c.date_now());
            if now - self.last_bind >= 2000.0 {
                self.last_bind = now;
                let found = bt.device_by_id(net, &bound_id);
                if found.as_ref().map(|d| &d.id) != self.device.as_ref().map(|d| &d.id) {
                    self.device = found.clone();
                }
                self.status = if found.is_some() { "selected" } else { "awaiting-pairing" };
                self.error = Value::Null;
            }
        } else if self.bound.is_some() {
            self.bound = None;
        }

        if scan_edge {
            self.status = "scanning";
            self.error = Value::Null;
            let mut filters: Vec<Value> = Vec::new();
            let mut optional = Vec::new();
            if filter != "any" && !filter.starts_with("---") {
                let uuid = if filter == "custom" { custom } else { filter };
                if !uuid.is_empty() {
                    let mut f = latch_value::Map::new();
                    f.insert("services".into(), Value::array(vec![Value::Str(uuid.clone())]));
                    filters.push(Value::object(f));
                    optional.push(Value::Str(uuid));
                }
            }
            if !name_filter.is_empty() {
                let mut f = match filters.first() {
                    Some(Value::Object(m)) => (**m).clone(),
                    _ => latch_value::Map::new(),
                };
                f.insert("namePrefix".into(), Value::Str(name_filter));
                if filters.is_empty() {
                    filters.push(Value::object(f));
                } else {
                    filters[0] = Value::object(f);
                }
            }
            let accept_all = filters.is_empty();
            match bt.scan(net, filters, optional, accept_all) {
                Ok(Some(d)) => {
                    self.device = Some(d);
                    self.status = "selected";
                }
                Ok(None) => self.status = "cancelled",
                Err(e) => {
                    self.error = Value::Str(e.message);
                    self.status = "error";
                }
            }
        }

        let d = self.device.as_ref();
        out.insert("device".into(), d.map_or(Value::Null, device_handle));
        out.insert("deviceName".into(), Value::Str(d.and_then(|d| d.name.clone()).unwrap_or_default()));
        out.insert("deviceId".into(), Value::Str(d.map(|d| d.id.clone()).unwrap_or_default()));
        out.insert("scanning".into(), Value::Bool(false));
        out.insert("status".into(), Value::from(self.status));
        out.insert("error".into(), self.error.clone());
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Scanner>("ble-scanner")];
