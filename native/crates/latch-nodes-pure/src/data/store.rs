//! `store`: src/renderer/registry/data/store/node.ts
//!
//! A value under a name, kept by the host's table ([`super::store_values`]) so it outlives a run;
//! Store nodes with the same name and scope share it.

use super::sequence::Seen;
use super::store_values::{StoreValues, id_of};
use latch_core::net::NoNet;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

const TRIGGER: f64 = 1.0;

/// `storeState`: the stored version it last saw (Changed fires on a new one).
pub struct Store {
    version: f64,
    id: String,
    error: Option<String>,
    seen: Seen,
}

impl Default for Store {
    fn default() -> Self {
        Store { version: -1.0, id: String::new(), error: None, seen: Seen::default() }
    }
}

impl Node for Store {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // An empty wired name used to write to the default "my-value", shared with every Store
        // left on it.
        let key = ctx.wired_or_typed("key", "my-value");
        // `scopeFor`: '*' for all flows, else the node's flow (none known: nowhere to keep it).
        let scope = if ctx.str("scope", "flow") == "all" {
            "*".to_owned()
        } else {
            match ctx.flow_of_node() {
                Some(f) => f.to_owned(),
                None => {
                    return Ok(outputs([
                        ("value", Value::Undefined),
                        ("exists", Value::Bool(false)),
                        ("ready", Value::Bool(false)),
                        ("changed", Value::Num(0.0)),
                        ("error", Value::from("")),
                    ]));
                }
            }
        };
        let id = format!("{scope}:{key}");
        if id != self.id {
            self.id = id;
            self.version = -1.0;
            self.seen.forget();
        }
        let timer_now = ctx.total_time * 1000.0;
        let clear = ctx.trig("clear");
        let get = ctx.trig("get");
        // Set wired: on its trigger. Unwired: whenever Value changes after loading; the value
        // already there when it loads is only the baseline, so an upstream node starting over
        // after a reload (a Counter back at 0) doesn't overwrite what was remembered. Set's edge
        // is read only when it's wired, as `ctx.trig` is in the page.
        let set_wired = ctx.inputs.contains_key("set");
        let set = set_wired && ctx.trig("set");
        let value = ctx.input("value").clone();
        let value_wired = ctx.inputs.contains_key("value");

        let (values, net, _) = ctx.shared_net::<StoreValues>();
        let mut none = NoNet;
        let net = net.unwrap_or(&mut none);
        values.pump(net, timer_now);
        if clear {
            values.clear(net, &scope, &key, timer_now);
        }
        if get {
            values.reload(net, &scope, &key);
        }
        let (serial, mut entry) = values.read(net, &scope, &key);

        let wants_write = if set_wired {
            set && !matches!(value, Value::Undefined)
        } else if value_wired && entry.loaded {
            let first = !self.seen.seen();
            // `itemArrived(ctx, s, 'value', 'set')`, Set unwired: a set Value that changed.
            self.seen.arrive(&value) && !first
        } else {
            false
        };
        if wants_write {
            self.error = values.write(net, &scope, &key, &value, timer_now);
            // The node holds the cache's entry itself, so it sees its own write.
            if let Some(now) = values.now(&id_of(&scope, &key), serial) {
                entry = now.clone();
            }
        }
        let changed = entry.loaded && entry.version != self.version && self.version != -1.0;
        if entry.loaded {
            self.version = entry.version;
        }
        Ok(outputs([
            ("value", entry.value),
            ("exists", Value::Bool(entry.exists)),
            ("ready", Value::Bool(entry.loaded)),
            ("changed", Value::Num(if changed { TRIGGER } else { 0.0 })),
            ("error", Value::from(self.error.as_deref().unwrap_or(""))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Store>("store")];
