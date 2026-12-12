//! `mqtt`: src/renderer/engine/executors/mqtt.ts (its definition is
//! src/renderer/registry/connectivity/mqtt/node.ts).

use latch_core::inbox::{Deliver, Inbox};
use latch_core::net::{Listener, Net, Status, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Value, strict_eq};

/// A message the listener let through: its data, and its topic (`null` when it came without one).
type Received = (Value, Value);

/// `mqttState`, made on the node's first frame.
struct State {
    last_message: Value,
    last_topic: Value,
    /// What arrived between frames (every message counts, plan E1).
    inbox: Inbox<Received>,
    /// The last publish the client or broker refused, until one goes through; `undefined` until a
    /// publish settles.
    publish_error: Value,
    /// Publishes that haven't settled.
    pending: Vec<Ticket>,
}

impl State {
    fn new() -> State {
        State {
            last_message: Value::Null,
            last_topic: Value::Null,
            inbox: Inbox::default(),
            publish_error: Value::Undefined,
            pending: Vec::new(),
        }
    }
}

/// `nodeSubscriptions`: what this node listens for, and where.
struct Sub {
    connection_id: Value,
    topic: Value,
    listener: Listener,
}

#[derive(Default)]
pub struct Mqtt {
    state: Option<State>,
    sub: Option<Sub>,
}

/// `(ctx.inputs.get(id) as string) ?? (ctx.controls.get(id) as string) ?? ''`: the raw value,
/// whatever its type.
fn input_or_control(ctx: &Ctx<'_>, id: &str) -> Value {
    [ctx.input(id), ctx.control(id)]
        .into_iter()
        .find(|v| !v.is_nullish())
        .cloned()
        .unwrap_or_else(|| Value::Str(String::new()))
}

/// The listener's filter: `message.topic === topic || topic has a wildcard`, then
/// `matchMqttTopic(topic, message.topic ?? '')`. A topic that isn't a string lets nothing through
/// (the TypeScript listener throws on it, and the message is lost).
fn lets_through(topic: &Value, message_topic: Option<&str>) -> bool {
    let Value::Str(pattern) = topic else { return false };
    if message_topic != Some(pattern.as_str()) && !pattern.contains('#') && !pattern.contains('+') {
        return false;
    }
    match_mqtt_topic(pattern, message_topic.unwrap_or(""))
}

/// `matchMqttTopic`: `+` one level, `#` the rest.
fn match_mqtt_topic(pattern: &str, topic: &str) -> bool {
    if pattern == topic || pattern == "#" {
        return true;
    }
    let pattern_parts: Vec<&str> = pattern.split('/').collect();
    let topic_parts: Vec<&str> = topic.split('/').collect();
    for (i, p) in pattern_parts.iter().enumerate() {
        match *p {
            "#" => return true,
            "+" if i >= topic_parts.len() => return false,
            "+" => {}
            _ if topic_parts.get(i) != Some(p) => return false,
            _ => {}
        }
    }
    pattern_parts.len() == topic_parts.len()
}

/// What the listener let through since it was last asked, into the inbox: what the TypeScript
/// listener did as each message arrived. Done again just before a listener goes, so a live host's
/// messages that came in during the frame count, as they had in the TypeScript.
fn drain(net: &mut dyn Net, sub: &Sub, inbox: &mut Inbox<Received>) {
    for m in net.take(sub.listener) {
        if lets_through(&sub.topic, m.topic.as_deref()) {
            let topic = m.topic.map_or(Value::Null, Value::Str);
            inbox.receive((m.data, topic));
        }
    }
}

/// The MQTT handle of connection `id`, which `ctx.connection` found this frame.
fn handle<'n>(net: &'n mut dyn Net, id: &str) -> &'n mut dyn latch_core::net::Mqtt {
    net.connection(id).and_then(|c| c.mqtt()).expect("a host's mqtt connection has an MQTT handle")
}

/// The subscription's dispose: the listener goes, and the broker lets go of the topic, on the
/// connection the subscription was made on (`releaseTopic`, a closure over that handle).
fn release(net: &mut dyn Net, sub: Sub) {
    net.unlisten(sub.listener);
    if let Some(m) = net.listener_connection(sub.listener).and_then(|c| c.mqtt()) {
        m.unsubscribe(&sub.topic);
    }
}

impl Node for Mqtt {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = input_or_control(ctx, "connectionId");
        let topic = input_or_control(ctx, "topic");
        let publish_data = ctx.input("publish").clone();
        // Edge state updates every frame, before the not-connected early returns, so a trigger
        // held across a disconnect doesn't publish on reconnect.
        let trigger = ctx.input("trigger");
        let fire = ctx.rising_edge("trigger", trigger);
        let qos = ctx.control_or("qos", Value::Num(0.0));

        let state = self.state.get_or_insert_with(State::new);
        // What the TypeScript's callbacks wrote in as it happened: the messages the listener let
        // through, then the publishes that settled, the last to settle winning.
        if let Some(net) = ctx.net() {
            if let Some(sub) = &self.sub {
                drain(net, sub, &mut state.inbox);
            }
            let mut settled = Vec::new();
            state.pending.retain(|&t| match net.settled(t) {
                Some(s) => {
                    settled.push(s);
                    false
                }
                None => true,
            });
            settled.sort_by_key(|s| s.seq);
            for s in settled {
                state.publish_error = match s.result {
                    Ok(()) => Value::Null,
                    Err(e) => Value::Str(format!("Publish refused: {e}")),
                };
            }
        }

        let mut out = Outputs::new();
        // Before any early return, so a node that isn't connected still says what it has.
        out.insert("received".into(), Value::Bool(false));
        out.insert("messages".into(), Value::array(Vec::new()));
        out.insert("dropped".into(), Value::Num(state.inbox.dropped() as f64));
        let early = |mut out: Outputs, state: &State, error: &str| {
            out.insert("message".into(), state.last_message.clone());
            out.insert("topic".into(), state.last_topic.clone());
            out.insert("connected".into(), Value::Bool(false));
            out.insert("error".into(), Value::Str(error.into()));
            Ok(out)
        };

        if !connection_id.truthy() {
            return early(out, state, "No connection selected");
        }
        // The no-secret handle, auto-connecting with the shared throttle.
        let Some(is_connected) = ctx.connection(Some("mqtt")).map(|c| c.status() == Status::Connected) else {
            return early(out, state, "Connection not found or not available");
        };
        if !is_connected {
            return early(out, state, "Not connected");
        }
        // The handle again, by the id `ctx.connection` found it by.
        let Value::Str(handle_id) = ctx.read("connectionId") else {
            unreachable!("ctx.connection found a connection, so the id is a string")
        };
        let net = ctx.net().expect("ctx.connection found a connection, so there is a host");

        let existing = self.sub.is_some();
        let changed = self
            .sub
            .as_ref()
            .is_none_or(|s| !strict_eq(&s.connection_id, &connection_id) || !strict_eq(&s.topic, &topic));
        if topic.truthy() && changed {
            // Only the old listener goes: subscribe replaces the broker's subscription, so the old
            // topic stays subscribed.
            if let Some(old) = self.sub.take() {
                drain(net, &old, &mut state.inbox);
                net.unlisten(old.listener);
            }
            let m = handle(net, handle_id);
            m.subscribe(&topic, &qos);
            let listener = m.listen();
            self.sub = Some(Sub { connection_id: connection_id.clone(), topic: topic.clone(), listener });
        }
        // A cleared topic lets go of everything.
        if !topic.truthy() && existing {
            if let Some(old) = self.sub.take() {
                drain(net, &old, &mut state.inbox);
                release(net, old);
            }
        }

        // Publish on the trigger's rising edge only.
        if fire && !matches!(publish_data, Value::Undefined) && topic.truthy() {
            let ticket = handle(net, handle_id).publish(&topic, &publish_data, &qos);
            state.pending.push(ticket);
        }

        let got = state.inbox.deliver(Deliver::from_control(ctx.control("deliver")));
        if let Some((data, topic)) = got.item {
            state.last_message = data;
            state.last_topic = topic;
        }
        out.insert("message".into(), state.last_message.clone());
        out.insert("topic".into(), state.last_topic.clone());
        out.insert("received".into(), Value::Bool(got.received));
        out.insert("messages".into(), Value::array(got.batch.into_iter().map(|(data, _)| data).collect()));
        out.insert("dropped".into(), Value::Num(got.dropped as f64));
        out.insert("connected".into(), Value::Bool(true));
        out.insert(
            "error".into(),
            if state.publish_error.is_nullish() { Value::Null } else { state.publish_error.clone() },
        );
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(sub) = self.sub.take() {
            release(net, sub);
        }
        self.state = None;
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Mqtt>("mqtt")];

#[cfg(test)]
mod tests {
    use super::match_mqtt_topic;

    #[test]
    fn wildcards_match_as_match_mqtt_topic_does() {
        for (p, t, want) in [
            ("a/b", "a/b", true),
            ("a/+", "a/c", true),
            ("a/+", "a/b/c", false),
            ("a/+", "a", false),
            ("a/#", "a", true),
            ("a/#", "a/b/c", true),
            ("+/+/#", "x", false),
            ("+/+/#", "x/y", true),
            ("#", "", true),
            ("a/b", "a/c", false),
            ("a//b", "a//b", true),
            ("a/+/b", "a//b", true),
        ] {
            assert_eq!(match_mqtt_topic(p, t), want, "{p} {t}");
        }
    }
}
