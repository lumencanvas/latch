//! The cameras and microphones that nodes share, one a device
//! (`packages/engine-ts/src/shared/devices.ts`): the last node to let go of one (Stop, delete,
//! switched off, another device picked) closes it. An ask takes as long as the person does, and the
//! frame goes on meanwhile.

use crate::Ctx;
use crate::net::{Net, Ticket};
use crate::shared::Shared;
use indexmap::IndexMap;
use latch_value::Value;
use latch_value::number::to_js_string;
use std::collections::HashMap;

/// Whichever one the system uses, as device controls save it (`DEFAULT_DEVICE`).
pub const DEFAULT_DEVICE: &str = "default";

/// A refused device is asked for again after this (`RETRY_MS`), so that a denied permission isn't
/// asked for on every frame.
const RETRY_MS: f64 = 3000.0;

/// What kind of device: how the host opens one, and closes it.
pub trait Device: 'static {
    /// One that's open, as a node uses it.
    type Opened: Clone + Send;
    fn ask(net: &mut dyn Net, device: &str) -> Ticket;
    /// How `ticket` went, once: None while the person is asked.
    fn answer(net: &mut dyn Net, ticket: Ticket) -> Option<Result<Self::Opened, ()>>;
    /// Lets go of one that's open, or (`Err`) of the ask for it.
    fn close(net: &mut dyn Net, device: &str, opened: Result<Self::Opened, Ticket>);
}

enum State<T> {
    Asked(Ticket),
    Open(T),
    /// When (ms since 1970).
    Refused(f64),
}

/// What a node has of the device it picked.
pub enum Use<T> {
    Open(T),
    /// The person is still being asked.
    Asked,
    Refused,
}

/// A flow's devices of one kind.
pub struct Devices<D: Device> {
    /// The device each node uses.
    uses: IndexMap<String, String>,
    states: HashMap<String, State<D::Opened>>,
}

impl<D: Device> Default for Devices<D> {
    fn default() -> Self {
        Devices { uses: IndexMap::new(), states: HashMap::new() }
    }
}

impl<D: Device> Devices<D> {
    fn let_go(&mut self, net: &mut dyn Net, node: &str) {
        let Some(device) = self.uses.shift_remove(node) else { return };
        if self.uses.values().any(|d| *d == device) {
            return;
        }
        match self.states.remove(&device) {
            Some(State::Open(opened)) => D::close(net, &device, Ok(opened)),
            Some(State::Asked(ticket)) => D::close(net, &device, Err(ticket)),
            Some(State::Refused(_)) | None => {}
        }
    }
}

impl<D: Device> Shared for Devices<D> {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.uses.keys().filter(|id| !valid(id)).cloned().collect();
        gone.iter().for_each(|id| self.let_go(net, id));
    }

    fn dispose_all(&mut self, net: &mut dyn Net) {
        let all: Vec<String> = self.uses.keys().cloned().collect();
        all.iter().for_each(|id| self.let_go(net, id));
    }
}

/// The device this node `picked`, opened if it isn't.
pub fn use_device<D: Device>(ctx: &mut Ctx<'_>, picked: &Value) -> Use<D::Opened> {
    let node = ctx.node_id.to_owned();
    let device = if picked.truthy() { to_js_string(picked) } else { DEFAULT_DEVICE.into() };
    let (devices, Some(net), _) = ctx.shared_net::<Devices<D>>() else { return Use::Refused };
    if devices.uses.get(&node).is_none_or(|d| *d != device) {
        devices.let_go(net, &node);
        devices.uses.insert(node, device.clone());
    }
    let refused_at = match devices.states.get(&device) {
        Some(State::Open(opened)) => return Use::Open(opened.clone()),
        Some(&State::Asked(ticket)) => return answered::<D>(ctx, device, ticket),
        Some(&State::Refused(at)) => at,
        None => f64::NEG_INFINITY,
    };
    if ctx.date_now() - refused_at < RETRY_MS {
        return Use::Refused;
    }
    let (devices, Some(net), _) = ctx.shared_net::<Devices<D>>() else { return Use::Refused };
    let ticket = D::ask(net, &device);
    devices.states.insert(device.clone(), State::Asked(ticket));
    answered::<D>(ctx, device, ticket)
}

fn answered<D: Device>(ctx: &mut Ctx<'_>, device: String, ticket: Ticket) -> Use<D::Opened> {
    let (devices, Some(net), _) = ctx.shared_net::<Devices<D>>() else { return Use::Refused };
    match D::answer(net, ticket) {
        None => Use::Asked,
        Some(Ok(opened)) => {
            devices.states.insert(device, State::Open(opened.clone()));
            Use::Open(opened)
        }
        Some(Err(())) => {
            let at = ctx.date_now();
            ctx.shared::<Devices<D>>().states.insert(device, State::Refused(at));
            Use::Refused
        }
    }
}

/// This node lets go of the one it uses.
pub fn release<D: Device>(ctx: &mut Ctx<'_>) {
    let node = ctx.node_id.to_owned();
    if let (devices, Some(net), _) = ctx.shared_net::<Devices<D>>() {
        devices.let_go(net, &node);
    }
}
