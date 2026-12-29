//! `osc`: src/renderer/registry/connectivity/osc/node.ts, with the OSC codec from
//! registry/connectivity/shared.ts (`encodeOSCMessage`, `decodeOSCMessage`, `decodeOSCPacket`).
//! Text frames are skipped by the live host (the node reads binary).
//!
//! The node owns its socket (`new WebSocket(ws://host:port)`), not a connection. What its handlers
//! did as events came (connected, error, messages into the inbox) is done here at the start of the
//! frame, in the order the events happened.

use latch_core::inbox::{Deliver, Inbox};
use latch_core::net::{Net, SocketEvent, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_js_string;
use latch_value::{Map, Value, json};

/// `encodeOSCString`: UTF-8, NUL-terminated, padded to a multiple of four.
fn encode_string(s: &str, out: &mut Vec<u8>) {
    out.extend_from_slice(s.as_bytes());
    let padded = (s.len() + 1).div_ceil(4) * 4;
    out.resize(out.len() + padded - s.len(), 0);
}

/// `isInt32`: an integer that fits int32 sends as `i`; any other number as `f`.
fn is_int32(n: f64) -> bool {
    n.is_finite() && n.trunc() == n && (-2_147_483_648.0..=2_147_483_647.0).contains(&n)
}

/// `encodeOSCMessage`: int32s as `i`, other numbers as `f` (float32), strings as `s`, booleans as
/// `T`/`F`; anything else is left out.
pub fn encode(address: &str, args: &[Value]) -> Vec<u8> {
    let mut tag = String::from(",");
    for a in args {
        match a {
            Value::Num(n) if is_int32(*n) => tag.push('i'),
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
            Value::Num(n) if is_int32(*n) => out.extend_from_slice(&(*n as i32).to_be_bytes()),
            Value::Num(n) => out.extend_from_slice(&(*n as f32).to_be_bytes()),
            Value::Str(s) => encode_string(s, &mut out),
            _ => {}
        }
    }
    out
}

/// `new TextDecoder().decode(bytes)`: UTF-8, bad sequences replaced, a leading BOM dropped.
fn text(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    String::from_utf8_lossy(bytes).into_owned()
}

/// `data.indexOf(0, from)`: the NUL at or after `from`.
fn nul(data: &[u8], from: usize) -> Option<usize> {
    data.get(from..)?.iter().position(|&b| b == 0).map(|i| from + i)
}

/// `afterString`: past a NUL-terminated string that ends at `end`, padded to four bytes.
fn after_string(end: usize) -> usize {
    (end + 1).div_ceil(4) * 4
}

/// `[ ]` arrays still open, innermost last; closing one puts it in the one around it.
struct Open(Vec<Vec<Value>>);

impl Open {
    fn push(&mut self, v: Value) {
        self.0.last_mut().expect("the arguments are always open").push(v);
    }

    fn close(&mut self) {
        if self.0.len() > 1 {
            let array = self.0.pop().expect("more than one open");
            self.push(Value::array(array));
        }
    }

    /// The arguments, with any array left open put where it began.
    fn finish(mut self) -> Vec<Value> {
        while self.0.len() > 1 {
            self.close();
        }
        self.0.pop().expect("the arguments are always open")
    }
}

/// `decodeOSCMessage`: the address and arguments, or `None` for a message it can't read (no NUL
/// after the address or a string, an argument past the end). No type tag string: no arguments.
/// An unknown type ends the arguments.
pub fn decode(data: &[u8]) -> Option<(String, Vec<Value>)> {
    let address_end = nul(data, 0)?;
    let address = text(&data[..address_end]);
    let mut offset = after_string(address_end);

    if data.get(offset) != Some(&b',') {
        return Some((address, Vec::new()));
    }
    let tag_end = nul(data, offset)?;
    let tag = text(&data[offset + 1..tag_end]);
    offset = after_string(tag_end);

    // `bytes(n)` and the DataView reads: what's past the end throws, and the message is dropped.
    let bytes = |at: usize, n: usize| data.get(at..at.checked_add(n)?);
    let word = |at: usize| -> Option<[u8; 4]> { bytes(at, 4)?.try_into().ok() };
    let byte_list = |b: &[u8]| Value::array(b.iter().map(|&x| Value::Num(f64::from(x))).collect());
    let mut open = Open(vec![Vec::new()]);
    for t in tag.chars() {
        match t {
            'i' => {
                open.push(Value::Num(f64::from(i32::from_be_bytes(word(offset)?))));
                offset += 4;
            }
            'f' => {
                open.push(Value::Num(f64::from(f32::from_be_bytes(word(offset)?))));
                offset += 4;
            }
            'h' => {
                let hi = i32::from_be_bytes(word(offset)?);
                let lo = u32::from_be_bytes(word(offset + 4)?);
                open.push(Value::Num(f64::from(hi) * 4_294_967_296.0 + f64::from(lo)));
                offset += 8;
            }
            'd' => {
                let b: [u8; 8] = bytes(offset, 8)?.try_into().ok()?;
                open.push(Value::Num(f64::from_be_bytes(b)));
                offset += 8;
            }
            't' => {
                let seconds = u32::from_be_bytes(word(offset)?);
                let fraction = u32::from_be_bytes(word(offset + 4)?);
                open.push(Value::Num(f64::from(seconds) + f64::from(fraction) / 4_294_967_296.0));
                offset += 8;
            }
            's' | 'S' => {
                let end = nul(data, offset)?;
                open.push(Value::Str(text(&data[offset..end])));
                offset = after_string(end);
            }
            'b' => {
                let size = i32::from_be_bytes(word(offset)?);
                offset += 4;
                let size = usize::try_from(size).ok()?;
                open.push(byte_list(bytes(offset, size)?));
                offset = (offset + size).div_ceil(4) * 4;
            }
            'c' => {
                let b = *data.get(offset + 3)?;
                open.push(Value::Str(char::from(b).to_string()));
                offset += 4;
            }
            'r' | 'm' => {
                open.push(byte_list(bytes(offset, 4)?));
                offset += 4;
            }
            'T' | 'I' => open.push(Value::Bool(true)),
            'F' => open.push(Value::Bool(false)),
            'N' => open.push(Value::Null),
            '[' => open.0.push(Vec::new()),
            ']' => open.close(),
            _ => return Some((address, open.finish())),
        }
    }
    Some((address, open.finish()))
}

/// `decodeOSCPacket`: a message, or the messages of a bundle (nested ones too, eight deep at
/// most), in order; time tags aren't waited for. An element past the end ends the bundle; a
/// message that can't be read is skipped.
pub fn decode_packet(data: &[u8], depth: u32) -> Vec<Received> {
    if !data.starts_with(b"#bundle\0") {
        return decode(data).into_iter().collect();
    }
    if depth >= 8 {
        return Vec::new();
    }
    let mut messages = Vec::new();
    let mut offset = 16; // past "#bundle" and the time tag
    while offset + 4 <= data.len() {
        let size = i32::from_be_bytes(data[offset..offset + 4].try_into().expect("four bytes"));
        offset += 4;
        let Ok(size) = usize::try_from(size) else { break };
        if size == 0 || offset + size > data.len() {
            break;
        }
        messages.extend(decode_packet(&data[offset..offset + size], depth + 1));
        offset += size;
    }
    messages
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
                    for m in decode_packet(&bytes, 0) {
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
                        st.socket = Some(Socket { ticket: net.socket_open(&url, None), open: false });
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

        // Send on change (no trigger port); nothing to send (no wire, or null) re-arms it.
        if send.is_nullish() {
            st.last_send = None;
        } else if let Some(s) = &st.socket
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

    /// A string as OSC pads it.
    fn st(s: &str) -> Vec<u8> {
        let mut out = Vec::new();
        encode_string(s, &mut out);
        out
    }

    fn int(n: i32) -> Vec<u8> {
        n.to_be_bytes().to_vec()
    }

    fn bundle(elements: &[Vec<u8>]) -> Vec<u8> {
        let mut out = st("#bundle");
        out.extend([0, 0, 0, 0, 0, 0, 0, 1]);
        for e in elements {
            out.extend(int(e.len() as i32));
            out.extend(e);
        }
        out
    }

    fn n(x: f64) -> Value {
        Value::Num(x)
    }

    fn list(xs: &[f64]) -> Value {
        Value::array(xs.iter().map(|&x| n(x)).collect())
    }

    #[test]
    fn a_message_round_trips_and_pads_to_four() {
        let args = [n(7.0), n(0.5), Value::Str("hi".into()), Value::Bool(true), Value::Null];
        let bytes = encode("/a/b", &args);
        assert_eq!(&bytes[..8], b"/a/b\0\0\0\0");
        assert_eq!(&bytes[8..16], b",ifsT\0\0\0");
        assert_eq!(bytes.len() % 4, 0);
        assert_eq!(decode(&bytes), Some(("/a/b".into(), args[..4].to_vec())));
    }

    #[test]
    fn an_integer_past_int32_goes_as_a_float() {
        let sent = encode("/n", &[n(2_147_483_648.0), n(-2_147_483_648.0), n(2_147_483_647.0), n(-2_147_483_649.0)]);
        assert_eq!(sent[4..12], st(",fiif")[..]);
        let (_, back) = decode(&sent).unwrap();
        assert_eq!(back, [n(2_147_483_648.0), n(-2_147_483_648.0), n(2_147_483_647.0), n(-2_147_483_648.0)]);
    }

    #[test]
    fn what_it_cant_read_is_dropped() {
        let unreadable: [Vec<u8>; 7] = [
            vec![],
            b"/a".to_vec(),
            [st("/a"), b",s".to_vec()].concat(),
            [st("/a"), st(",s"), b"hi".to_vec()].concat(),
            [st("/a"), st(",i"), vec![0, 0]].concat(),
            [st("/a"), st(",b"), int(8), vec![1, 2]].concat(),
            [st("/a"), st(",b"), int(-1)].concat(),
        ];
        for data in unreadable {
            assert_eq!(decode(&data), None, "{data:?}");
        }
    }

    #[test]
    fn no_type_tags_means_no_arguments() {
        assert_eq!(decode(&st("/ping")), Some(("/ping".into(), vec![])));
        assert_eq!(decode(&[st("/old"), int(5)].concat()), Some(("/old".into(), vec![])));
    }

    #[test]
    fn every_standard_type_is_read() {
        let data = [
            st("/t"),
            st(",bdhtcrmNIS[i]s"),
            int(3),
            vec![1, 2, 3, 0],
            0.1f64.to_be_bytes().to_vec(),
            int(1),
            int(2),
            int(2),
            vec![0x80, 0, 0, 0],
            int(0x41),
            vec![1, 2, 3, 4],
            vec![0, 0x90, 60, 100],
            st("sym"),
            int(7),
            st("end"),
        ]
        .concat();
        let want = vec![
            list(&[1.0, 2.0, 3.0]),
            n(0.1),
            n(4_294_967_298.0),
            n(2.5),
            Value::Str("A".into()),
            list(&[1.0, 2.0, 3.0, 4.0]),
            list(&[0.0, 144.0, 60.0, 100.0]),
            Value::Null,
            Value::Bool(true),
            Value::Str("sym".into()),
            list(&[7.0]),
            Value::Str("end".into()),
        ];
        assert_eq!(decode(&data), Some(("/t".into(), want)));
        // A high int64 word, a negative one, and an array left open.
        let more = [st("/h"), st(",hh[i[i"), int(-1), int(-1), int(0x7fff_ffff), int(-1), int(1), int(2)].concat();
        let nested = Value::array(vec![n(1.0), list(&[2.0])]);
        assert_eq!(decode(&more), Some(("/h".into(), vec![n(-1.0), n(9_223_372_036_854_775_807.0), nested])));
    }

    #[test]
    fn a_stray_close_bracket_is_ignored() {
        let data = [st("/z"), st(",]i]"), int(4)].concat();
        assert_eq!(decode(&data), Some(("/z".into(), vec![n(4.0)])));
    }

    #[test]
    fn an_unknown_type_ends_the_arguments() {
        let data = [st("/u"), st(",iXi"), int(1), int(2)].concat();
        assert_eq!(decode(&data), Some(("/u".into(), vec![n(1.0)])));
    }

    #[test]
    fn bundles_unpack_in_order_eight_deep_at_most() {
        let a = encode("/a", &[n(1.0)]);
        let b = encode("/b", &[n(2.0)]);
        let packet = [bundle(&[a.clone(), bundle(&[b])]), int(999), vec![1, 2]].concat();
        let got = decode_packet(&packet, 0);
        assert_eq!(got, vec![("/a".into(), vec![n(1.0)]), ("/b".into(), vec![n(2.0)])]);
        assert_eq!(decode_packet(&a, 0).len(), 1);
        assert_eq!(decode_packet(b"/", 0), vec![]);
        // An element's own bytes only: an int with no data doesn't read the next element.
        let short = [st("/s"), st(",i")].concat();
        assert_eq!(decode_packet(&bundle(&[short, encode("/n", &[n(9.0)])]), 0), vec![("/n".into(), vec![n(9.0)])]);
        let mut deep = encode("/deep", &[]);
        for _ in 0..8 {
            deep = bundle(&[deep]);
        }
        assert_eq!(decode_packet(&deep, 0), vec![("/deep".into(), vec![])]);
        assert_eq!(decode_packet(&bundle(&[deep]), 0), vec![]);
        assert_eq!(decode_packet(b"#bundle\0\0\0", 0), vec![], "too short for a time tag");
    }
}
