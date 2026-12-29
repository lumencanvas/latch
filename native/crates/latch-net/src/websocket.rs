//! `websocket`: packages/engine-ts/src/executors/websocket.ts (its definition is
//! src/renderer/registry/connectivity/websocket/node.ts).

use latch_core::inbox::{Deliver, Inbox};
use latch_core::net::{Listener, Net, Socket, Status};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Value, strict_eq};

/// `wsState`, made on the node's first frame.
struct State {
    last_message: Value,
    /// What arrived between frames (every message counts, plan E1).
    inbox: Inbox<Value>,
}

/// `nodeListeners`: the node's listener, and the connection it listens on.
struct Listening {
    connection_id: Value,
    listener: Listener,
}

#[derive(Default)]
pub struct WebSocket {
    state: Option<State>,
    listening: Option<Listening>,
}

/// `(ctx.inputs.get(id) as string) ?? (ctx.controls.get(id) as string) ?? ''`, raw.
fn input_or_control(ctx: &Ctx<'_>, id: &str) -> Value {
    [ctx.input(id), ctx.control(id)]
        .into_iter()
        .find(|v| !v.is_nullish())
        .cloned()
        .unwrap_or_else(|| Value::Str(String::new()))
}

/// What the listener heard since it was last asked, into the inbox: what the TypeScript listener
/// did as each message arrived.
fn drain(net: &mut dyn Net, l: &Listening, inbox: &mut Inbox<Value>) {
    for m in net.take(l.listener) {
        inbox.receive(m.data);
    }
}

/// The WebSocket handle of connection `id`, which `ctx.connection` found this frame.
fn handle<'n>(net: &'n mut dyn Net, id: &str) -> &'n mut dyn Socket {
    net.connection(id).and_then(|c| c.socket()).expect("a host's websocket connection has a WebSocket handle")
}

impl Node for WebSocket {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let connection_id = input_or_control(ctx, "connectionId");
        let send_data = ctx.input("send").clone();
        // Edge state updates every frame, before the not-connected early returns.
        let trigger = ctx.input("trigger");
        let fire = ctx.rising_edge("trigger", trigger);

        let state = self.state.get_or_insert_with(|| State { last_message: Value::Null, inbox: Inbox::default() });
        if let (Some(net), Some(l)) = (ctx.net(), &self.listening) {
            drain(net, l, &mut state.inbox);
        }

        let mut out = Outputs::new();
        out.insert("received".into(), Value::Bool(false));
        out.insert("messages".into(), Value::array(Vec::new()));
        out.insert("dropped".into(), Value::Num(state.inbox.dropped() as f64));
        let early = |mut out: Outputs, state: &State, error: &str| {
            out.insert("message".into(), state.last_message.clone());
            out.insert("connected".into(), Value::Bool(false));
            out.insert("error".into(), Value::Str(error.into()));
            Ok(out)
        };

        if !connection_id.truthy() {
            return early(out, state, "No connection selected");
        }
        let Some(is_connected) = ctx.connection(Some("websocket")).map(|c| c.status() == Status::Connected) else {
            return early(out, state, "Connection not found or not available");
        };
        if !is_connected {
            return early(out, state, "Not connected");
        }
        let Value::Str(handle_id) = ctx.read("connectionId") else {
            unreachable!("ctx.connection found a connection, so the id is a string")
        };
        let net = ctx.net().expect("ctx.connection found a connection, so there is a host");

        if self.listening.as_ref().is_none_or(|l| !strict_eq(&l.connection_id, &connection_id)) {
            if let Some(old) = self.listening.take() {
                drain(net, &old, &mut state.inbox);
                net.unlisten(old.listener);
            }
            let listener = handle(net, handle_id).listen();
            self.listening = Some(Listening { connection_id: connection_id.clone(), listener });
        }

        // Send on the trigger's rising edge only.
        if fire && !matches!(send_data, Value::Undefined) {
            handle(net, handle_id).send(&send_data);
        }

        let got = state.inbox.deliver(Deliver::from_control(ctx.control("deliver")));
        if let Some(data) = got.item {
            state.last_message = data;
        }
        out.insert("message".into(), state.last_message.clone());
        out.insert("received".into(), Value::Bool(got.received));
        out.insert("messages".into(), Value::array(got.batch));
        out.insert("dropped".into(), Value::Num(got.dropped as f64));
        out.insert("connected".into(), Value::Bool(true));
        out.insert("error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(l) = self.listening.take() {
            net.unlisten(l.listener);
        }
        self.state = None;
    }
}

pub const NODES: &[Ported] = &[Ported::new::<WebSocket>("websocket")];
