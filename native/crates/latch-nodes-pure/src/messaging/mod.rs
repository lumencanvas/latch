//! `packages/engine-ts/src/executors/messaging.ts`: Send and Receive, over a flow-wide [`MessageBus`].
//!
//! What the nodes share is [`Messaging`]: the bus, and which receivers took each channel's change
//! this frame (`receiveProcessed`). What each node last sent or saw is its own state. The
//! TypeScript's `activeReceiveNodes` is written and never read, so it isn't here.

pub mod bus;

use bus::MessageBus;
use latch_core::registry::{BusEnd, Ported};
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::same_value_zero;
use latch_value::{Value, strict_eq};

/// The flow-wide part of messaging.ts, with its lifecycle (`messaging-bus`): change flags and
/// processed marks clear at the end of each frame, removed nodes' marks go, Stop clears it all.
#[derive(Default)]
pub struct Messaging {
    pub bus: MessageBus,
    /// `receiveProcessed`: per channel (SameValueZero), the receivers that took its change.
    processed: Vec<(Value, Vec<String>)>,
}

impl Messaging {
    /// A channel's processed marks, made on first use (`receiveProcessed.get(channel)` or set).
    fn processed(&mut self, channel: &Value) -> &mut Vec<String> {
        let i = match self.processed.iter().position(|(k, _)| same_value_zero(k, channel)) {
            Some(i) => i,
            None => {
                self.processed.push((channel.clone(), Vec::new()));
                self.processed.len() - 1
            }
        };
        &mut self.processed[i].1
    }
}

impl Shared for Messaging {
    fn end_frame(&mut self) {
        self.bus.clear_change_flags();
        self.processed.iter_mut().for_each(|(_, ids)| ids.clear());
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn latch_core::net::Net) {
        self.processed.iter_mut().for_each(|(_, ids)| ids.retain(|id| valid(id)));
    }

    fn dispose_all(&mut self, _net: &mut dyn latch_core::net::Net) {
        self.processed.clear();
        self.bus.clear();
    }
}

/// `(ctx.controls.get('channel') as string) ?? 'default'`: the raw control, any type.
fn channel(ctx: &Ctx<'_>) -> Value {
    ctx.control_or("channel", Value::from("default"))
}

/// `send`: puts its value on the channel on a trigger's rising edge, or (Send on Change) when
/// the value isn't `===` the last it sent. It has no outputs.
pub struct SendNode {
    /// `sendPrevValues`: undefined until it sends.
    prev: Value,
}

impl Default for SendNode {
    fn default() -> Self {
        SendNode { prev: Value::Undefined }
    }
}

impl Node for SendNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        let channel = channel(ctx);
        let send_on_change = ctx.control_or("sendOnChange", Value::Bool(true));
        let has_trigger = ctx.rising_edge("trigger", ctx.input("trigger"));
        let value_changed = *value != Value::Undefined && !strict_eq(value, &self.prev);
        if (has_trigger || (send_on_change.truthy() && value_changed)) && *value != Value::Undefined {
            ctx.shared::<Messaging>().bus.send(&channel, value.clone());
            self.prev = value.clone();
        }
        Ok(Outputs::new())
    }
}

/// `receive`: the channel's value, and `changed` (1) the first time this node sees a change: the
/// bus's flag for this frame, or a value that moved since it last looked (it ran before the
/// sender, after the flag was cleared).
#[derive(Default)]
pub struct ReceiveNode {
    /// `receiveLastSeen`: none until it first runs.
    last: Option<Value>,
}

impl Node for ReceiveNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let channel = channel(ctx);
        let node_id = ctx.node_id;
        let messaging = ctx.shared::<Messaging>();
        let value = messaging.bus.get(&channel);
        let has_changed = messaging.bus.has_changed(&channel);
        let processed = messaging.processed(&channel);
        let already = processed.iter().any(|id| id == node_id);
        let missed = self.last.as_ref().is_some_and(|last| !strict_eq(last, &value));
        self.last = Some(value.clone());
        let changed = if (has_changed && !already) || missed {
            if !already {
                processed.push(node_id.to_owned());
            }
            1.0
        } else {
            0.0
        };
        Ok(outputs([("value", value), ("changed", Value::Num(changed))]))
    }
}

/// This category's nodes, all in this file (one TypeScript source).
pub const NODES: &[&[Ported]] = &[&[
    Ported::new::<ReceiveNode>("receive").bus(BusEnd::Receives),
    Ported::new::<SendNode>("send").bus(BusEnd::Sends).no_outputs("its value leaves by the message bus"),
]];
