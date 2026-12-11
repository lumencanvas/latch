//! `osc`: src/renderer/registry/connectivity/osc/node.ts, with the OSC codec from
//! registry/connectivity/shared.ts (`encodeOSCMessage`, `decodeOSCMessage`).
//!
//! The node owns its socket (`new WebSocket(ws://host:port)`), not a connection. What its handlers
//! did as events came (connected, error, messages into the inbox) is done here at the start of the
//! frame, in the order the events happened.

use latch_core::inbox::{Deliver, Inbox};
use latch_core::net::{Net, SocketEvent, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{to_int32, to_js_string};
use latch_value::{Map, Value, json};

/// `encodeOSCString`: UTF-8, NUL-terminated, padded to a multiple of four.
fn encode_string(s: &str, out: &mut Vec<u8>) {
    out.extend_from_slice(s.as_bytes());
    let padded = (s.len() + 1).div_ceil(4) * 4;
    out.resize(out.len() + padded - s.len(), 0);
}

/// `encodeOSCMessage`: integers as `i` (int32, wrapped), other numbers as `f` (float32), strings
/// as `s`, booleans as `T`/`F`; anything else is left out.
pub fn encode(address: &str, args: &[Value]) -> Vec<u8> {
    let mut tag = String::from(",");
    for a in args {
        match a {
            Value::Num(n) if is_integer(*n) => tag.push('i'),
            Value::Num(_) => tag.push('f'),
            Value::Str(_) => tag.push('s'),
            Value::Bool(b) => tag.push(if *b { 'T' } else { 'F' }),
            _ => {}
        }
    }
    let mut out = Vec::new();
    encode_string(address, &mut out);
    encode_string(&tag, &mut out);
    for a in args {
        match a {
            Value::Num(n) if is_integer(*n) => out.extend_from_slice(&to_int32(*n).to_be_bytes()),
            Value::Num(n) => out.extend_from_slice(&(*n as f32).to_be_bytes()),
            Value::Str(s) => encode_string(s, &mut out),
            _ => {}
        }
    }
    out
}

/// `Number.isInteger`.
fn is_integer(n: f64) -> bool {
    n.is_finite() && n.trunc() == n
}

/// `new TextDecoder().decode(bytes)`: UTF-8, bad sequences replaced, a leading BOM dropped.
fn text(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    String::from_utf8_lossy(bytes).into_owned()
}

/// The NUL at or after `from`. Where there is none the TypeScript reads past the end for ever
/// (`while (data[i] !== 0) i++`) and the tab hangs; here the message is dropped.
fn nul(data: &[u8], from: usize) -> Option<usize> {
    data.get(from..)?.iter().position(|&b| b == 0).map(|i| from + i)
}

fn padded(end: usize) -> usize {
    (end + 1).div_ceil(4) * 4
}

/// `decodeOSCMessage`: the address and arguments, or `None` where it throws (an argument past the
/// end). Type tags it doesn't know are skipped without reading their data.
pub fn decode(data: &[u8]) -> Option<(String, Vec<Value>)> {
    let address_end = nul(data, 0)?;
    let address = text(&data[..address_end]);
    let offset = padded(address_end);
    let tag_end = nul(data, offset)?;
    let tag = text(data.get(offset + 1..tag_end).unwrap_or(&[]));
    let mut offset = padded(tag_end);
    let mut args = Vec::new();
    let word = |at: usize| -> Option<[u8; 4]> { data.get(at..at + 4)?.try_into().ok() };
    for t in tag.chars() {
        match t {
            'i' => {
                args.push(Value::Num(f64::from(i32::from_be_bytes(word(offset)?))));
                offset += 4;
            }
            'f' => {
                args.push(Value::Num(f64::from(f32::from_be_bytes(word(offset)?))));
                offset += 4;
            }
            's' => {
                let end = nul(data, offset)?;
                args.push(Value::Str(text(&data[offset..end])));
                offset = padded(end);
            }
            'T' => args.push(Value::Bool(true)),
            'F' => args.push(Value::Bool(false)),
            _ => {}
        }
    }
    Some((address, args))
}

/// A message as the inbox keeps it.
type Received = (String, Vec<Value>);

/// The node's own socket.
struct Socket {
    ticket: Ticket,
    /// `readyState === OPEN`: opened, and no error or close since.
    open: bool,
}

/// `oscState`'s and `oscConnections`' entries for one node.
#[derive(Default)]
struct State {
    inbox: Inbox<Received>,
    socket: Option<Socket>,
    /// `:url`, the endpoint the socket was made for.
    url: Option<String>,
    /// `:lastSend`, what was last sent (as JSON).
    last_send: Option<String>,
    /// `:lastAttempt`, when it last dialled.
    last_attempt: Option<f64>,
    /// The cached outputs; unset, `getCached`'s default.
    address: Option<Value>,
    args: Option<Value>,
    value: Option<Value>,
    connected: Option<bool>,
    error: Option<Value>,
}

#[derive(Default)]
pub struct Osc {
    state: State,
}

/// `(ctx.inputs.get(id)) ?? (ctx.controls.get(id)) ?? fallback`, raw.
fn input_or_control(ctx: &Ctx<'_>, id: &str, fallback: Value) -> Value {
    [ctx.input(id), ctx.control(id)].into_iter().find(|v| !v.is_nullish()).cloned().unwrap_or(fallback)
}

/// `new WebSocket(url)` throws a SyntaxError for a URL that doesn't parse.
fn check_url(url: &str) -> Result<(), String> {
    url::Url::parse(url)
        .map(|_| ())
        .map_err(|_| format!("Failed to construct 'WebSocket': The URL '{url}' is invalid."))
}

impl State {
    /// What the socket's handlers did since the last frame.
    fn take_events(&mut self, net: &mut dyn Net) {
        let Some(socket) = &mut self.socket else { return };
        let mut closed = false;
        for e in net.socket_events(socket.ticket) {
            match e {
                SocketEvent::Open => {
                    socket.open = true;
                    self.connected = Some(true);
                    self.error = Some(Value::Null);
                    self.last_send = None; // a fresh link sends the current value again
                }
                SocketEvent::Message(bytes) => {
                    if let Some(m) = decode(&bytes) {
                        self.inbox.receive(m);
                    }
                }
                SocketEvent::Error => {
                    socket.open = false;
                    self.error = Some(Value::Str("OSC connection error".into()));
                    self.connected = Some(false);
                }
                SocketEvent::Close => {
                    socket.open = false;
                    self.connected = Some(false);
                    closed = true;
                }
            }
        }
        if closed {
            self.socket = None;
        }
    }

    /// Close the socket with its handlers off.
    fn drop_socket(&mut self, net: &mut dyn Net) {
        if let Some(s) = self.socket.take() {
            net.socket_close(s.ticket);
        }
    }
}

impl Node for Osc {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let host = input_or_control(ctx, "host", Value::Str("localhost".into()));
        let port = input_or_control(ctx, "port", Value::Num(8080.0));
        let address = input_or_control(ctx, "address", Value::Str("/clasp".into()));
        let send = ctx.input("send").clone();
        let connect = ctx.control_or("connect", Value::Bool(true));
        let now = ctx.date_now();
        let st = &mut self.state;
        if let Some(net) = ctx.net() {
            st.take_events(net);
        }

        let url = format!("ws://{}:{}", to_js_string(&host), to_js_string(&port));
        // Host or port changed: drop the old socket so the block below dials the new endpoint.
        if st.socket.is_some() && st.url.as_deref() != Some(url.as_str()) {
            if let Some(net) = ctx.net() {
                st.drop_socket(net);
            }
            st.connected = Some(false);
        }

        // Dial at most every two seconds.
        if connect.truthy() && st.socket.is_none() && now - st.last_attempt.unwrap_or(0.0) >= 2000.0 {
            st.last_attempt = Some(now);
            match check_url(&url) {
                Ok(()) => {
                    if let Some(net) = ctx.net() {
                        st.socket = Some(Socket { ticket: net.socket_open(&url), open: false });
                        st.url = Some(url);
                    }
                }
                Err(e) => st.error = Some(Value::Str(e)),
            }
        }

        if !connect.truthy() && st.socket.is_some() {
            if let Some(net) = ctx.net() {
                st.drop_socket(net);
            }
            st.connected = Some(false);
            st.last_send = None;
            st.last_attempt = None; // turning Connect back on dials at once
        }

        // Send on change (no trigger port); a disconnected input re-arms it.
        if send.is_nullish() {
            st.last_send = None;
        }
        if let (Some(s), false) = (&st.socket, matches!(send, Value::Undefined))
            && s.open
        {
            let args = match &send {
                Value::Array(items) => items.iter().cloned().collect(),
                other => vec![other.clone()],
            };
            let serialized = json::stringify(&Value::array(vec![address.clone(), Value::array(args.clone())]));
            if st.last_send != serialized {
                let bytes = encode(&to_js_string(&address), &args);
                let ticket = s.ticket;
                if let Some(net) = ctx.net() {
                    net.socket_send(ticket, &bytes);
                }
                st.last_send = serialized;
            }
        }

        let got = st.inbox.deliver(Deliver::from_control(ctx.control("deliver")));
        if let Some((addr, args)) = got.item {
            st.value = Some(args.first().cloned().unwrap_or(Value::Null));
            st.address = Some(Value::Str(addr));
            st.args = Some(Value::array(args));
        }
        let mut out = Outputs::new();
        out.insert("received".into(), Value::Bool(got.received));
        let batch = got.batch.into_iter().map(|(a, args)| {
            let mut m = Map::new();
            m.insert("address".into(), Value::Str(a));
            m.insert("args".into(), Value::array(args));
            Value::object(m)
        });
        out.insert("messages".into(), Value::array(batch.collect()));
        out.insert("dropped".into(), Value::Num(got.dropped as f64));
        out.insert("address".into(), st.address.clone().unwrap_or(address));
        out.insert("args".into(), st.args.clone().unwrap_or_else(|| Value::array(Vec::new())));
        out.insert("value".into(), st.value.clone().unwrap_or(Value::Null));
        out.insert("connected".into(), Value::Bool(st.connected.unwrap_or(false)));
        out.insert("error".into(), st.error.clone().unwrap_or(Value::Null));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.state.drop_socket(net);
        self.state = State::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Osc>("osc")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_round_trips_and_pads_to_four() {
        let args = [Value::Num(7.0), Value::Num(0.5), Value::Str("hi".into()), Value::Bool(true), Value::Null];
        let bytes = encode("/a/b", &args);
        assert_eq!(&bytes[..8], b"/a/b\0\0\0\0");
        assert_eq!(&bytes[8..16], b",ifsT\0\0\0");
        assert_eq!(bytes.len() % 4, 0);
        let (address, back) = decode(&bytes).unwrap();
        assert_eq!(address, "/a/b");
        assert_eq!(back, args[..4].to_vec());
        assert_eq!(encode("/x", &[Value::Num(4_294_967_297.0)])[8..], 1i32.to_be_bytes());
    }

    #[test]
    fn what_the_typescript_reads_past_the_end_of_is_dropped() {
        assert_eq!(decode(b"/no-nul"), None);
        assert_eq!(decode(b"/a\0\0"), None, "no type tags");
        assert_eq!(decode(b"/a\0\0,i\0\0\0\0"), None, "an int cut short");
        assert_eq!(decode(b"/a\0\0,s\0\0ab"), None, "a string with no end");
    }
}
