//! `serial`: src/renderer/registry/connectivity/serial/node.ts
//!
//! The browser's executor awaits the chooser, the open and each write within its frame, and a read
//! loop fills the line inbox between frames. Here the host does the first three at once
//! ([`Net::serial_open`], [`Net::serial_write`]) and keeps what the port said for the node's next
//! frame ([`Net::serial_read`]), which plays it as the read loop would have.
//!
//! Raw Data and the unfinished line keep their newest 65,536 UTF-16 units, as the TypeScript does.
//! Where that cut splits a surrogate pair the TypeScript keeps a lone half, which no Rust string
//! can hold; it is kept as U+FFFD, what the browser makes of it on the way out (one unit either
//! way, so later cuts agree).

use latch_core::inbox::{Deliver, Delivery, Inbox};
use latch_core::net::{Net, SerialEvent, SerialIo, SerialOpen, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{parse_float, to_js_string};
use latch_value::{Value, strict_eq};

/// Raw Data and the unfinished line keep at most this many UTF-16 units.
const MAX_BUFFER_SIZE: usize = 64 * 1024;

/// `new TextDecoder()` used with `{ stream: true }`: UTF-8, bad bytes as U+FFFD (maximal
/// subparts, as the WHATWG decoder and Rust both do), a character split across reads held back.
#[derive(Default)]
pub struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    pub fn decode(&mut self, chunk: &[u8]) -> String {
        let mut buf = std::mem::take(&mut self.pending);
        buf.extend_from_slice(chunk);
        let mut out = String::new();
        let mut rest = &buf[..];
        loop {
            match std::str::from_utf8(rest) {
                Ok(s) => {
                    out.push_str(s);
                    break;
                }
                Err(e) => {
                    let (good, bad) = rest.split_at(e.valid_up_to());
                    out.push_str(std::str::from_utf8(good).unwrap_or_default());
                    match e.error_len() {
                        Some(n) => {
                            out.push('\u{fffd}');
                            rest = &bad[n..];
                        }
                        None => {
                            self.pending = bad.to_vec();
                            break;
                        }
                    }
                }
            }
        }
        out
    }
}

/// `s.slice(-n)` on a JavaScript string: its last `n` UTF-16 units, a pair cut in half kept as
/// U+FFFD.
fn last_units(s: &str, n: usize) -> String {
    let mut units = 0;
    for (i, c) in s.char_indices().rev() {
        units += c.len_utf16();
        if units > n {
            let rest = &s[i + c.len_utf8()..];
            return if units - n == 1 && c.len_utf16() == 2 { format!("\u{fffd}{rest}") } else { rest.to_owned() };
        }
    }
    s.to_owned()
}

fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `takeLines`: the complete lines (CRLF or LF) and the unfinished rest.
pub fn take_lines(pending: &str) -> (Vec<String>, String) {
    let mut parts: Vec<&str> = pending.split('\n').collect();
    let rest = parts.pop().unwrap_or("").to_owned();
    (parts.into_iter().map(|l| l.strip_suffix('\r').unwrap_or(l).to_owned()).collect(), rest)
}

#[derive(Default)]
pub struct Serial {
    port: Option<Ticket>,
    /// One attempt per Connect: a refused or failed open isn't retried until Connect goes off.
    failed: bool,
    /// The port being chosen, then the write still going, where the host answers later.
    opening: Option<Ticket>,
    writing: Option<Ticket>,
    /// What this frame (its number) delivered while one of those was, for a host that runs the
    /// node again within the frame.
    delivered: Option<(f64, Delivery<String>)>,
    decoder: Utf8Stream,
    data: Option<String>,
    partial: String,
    inbox: Inbox<String>,
    line: Option<String>,
    value: Option<f64>,
    connected: Option<bool>,
    /// `undefined` until something sets it (an output of `null` either way).
    error: Option<Value>,
    /// The value last sent, until Send empties or the link changes.
    last_send: Option<Value>,
}

impl Serial {
    fn opened(&mut self, opened: Result<Ticket, String>) {
        self.connected = Some(opened.is_ok());
        match opened {
            Ok(port) => {
                self.port = Some(port);
                self.error = Some(Value::Null);
                self.last_send = None;
            }
            Err(message) => {
                self.error = Some(Value::Str(message));
                self.failed = true;
            }
        }
    }

    fn wrote(&mut self, wrote: Result<(), String>) {
        self.error = Some(wrote.map_or_else(|m| Value::Str(format!("Write failed: {m}")), |()| Value::Null));
    }

    /// The read loop's work for what arrived.
    fn heard(&mut self, net: &mut dyn Net) {
        let Some(port) = self.port else { return };
        for e in net.serial_read(port) {
            match e {
                SerialEvent::Data(bytes) => {
                    let text = self.decoder.decode(&bytes);
                    let mut data = self.data.take().unwrap_or_default();
                    data.push_str(&text);
                    if utf16_len(&data) > MAX_BUFFER_SIZE {
                        data = last_units(&data, MAX_BUFFER_SIZE);
                    }
                    self.data = Some(data);
                    let (lines, rest) = take_lines(&(std::mem::take(&mut self.partial) + &text));
                    self.partial = last_units(&rest, MAX_BUFFER_SIZE);
                    for line in lines {
                        self.inbox.receive(line);
                    }
                }
                SerialEvent::End(error) => {
                    if let Some((name, message)) = error
                        && name != "NetworkError"
                    {
                        self.error = Some(Value::Str(message));
                    }
                    // The loop ended (unplugged, a device error): the link goes, and Connect must
                    // go off and on to open it again.
                    net.serial_close(port);
                    self.port = None;
                    self.connected = Some(false);
                    self.failed = true;
                    return;
                }
            }
        }
    }
}

impl Node for Serial {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let baud = match ctx.control("baudRate") {
            v if v.is_nullish() => Value::Num(9600.0),
            v => v.clone(),
        };
        let connect = ctx.control("connect").truthy();
        let send = ctx.inputs.get("send").cloned().unwrap_or(Value::Undefined);
        let deliver = Deliver::from_control(ctx.control("deliver"));
        let frame = ctx.frame_count;
        let mut out = Outputs::new();
        let Some(net) = ctx.net().filter(|n| n.serial_supported()) else {
            out.insert("data".into(), Value::Null);
            out.insert("connected".into(), Value::Bool(false));
            out.insert("error".into(), Value::from("Web Serial API not supported"));
            return Ok(out);
        };
        self.heard(net);

        if !connect {
            self.failed = false;
        }
        if connect && self.port.is_none() && self.opening.is_none() && !self.failed {
            match net.serial_open(&baud) {
                SerialOpen::Done(opened) => self.opened(opened),
                SerialOpen::Pending(ticket) => self.opening = Some(ticket),
            }
        }
        if let Some(opened) = self.opening.and_then(|t| net.serial_opened(t, true)) {
            self.opening = None;
            self.opened(opened);
        }
        if !connect && let Some(port) = self.port.take() {
            net.serial_close(port);
            self.connected = Some(false);
            self.last_send = None;
        }

        // Send on change; an empty value re-arms it.
        if !send.truthy() {
            self.last_send = None;
        }
        if let Some(port) = self.port
            && send.truthy()
            && !self.last_send.as_ref().is_some_and(|last| strict_eq(last, &send))
        {
            self.last_send = Some(send.clone());
            match net.serial_write(port, to_js_string(&send).as_bytes()) {
                SerialIo::Done(wrote) => self.wrote(wrote),
                SerialIo::Pending(ticket) => self.writing = Some(ticket),
            }
        }
        if let Some(wrote) = self.writing.and_then(|t| net.serial_written(t, true)) {
            self.writing = None;
            self.wrote(wrote);
        }

        out.insert("data".into(), Value::Str(self.data.clone().unwrap_or_default()));
        let got = match self.delivered.take() {
            Some((at, got)) if at == frame => got,
            _ => self.inbox.deliver(deliver),
        };
        if self.opening.is_some() || self.writing.is_some() {
            self.delivered = Some((frame, got.clone()));
        }
        if got.received
            && let Some(item) = got.item
        {
            let num = parse_float(&item);
            if !num.is_nan() {
                self.value = Some(num);
            }
            self.line = Some(item);
        }
        out.insert("received".into(), Value::Bool(got.received));
        out.insert("lines".into(), Value::array(got.batch.into_iter().map(Value::Str).collect()));
        out.insert("dropped".into(), Value::Num(got.dropped as f64));
        out.insert("line".into(), Value::Str(self.line.clone().unwrap_or_default()));
        out.insert("value".into(), Value::Num(self.value.unwrap_or(0.0)));
        out.insert("connected".into(), Value::Bool(self.connected.unwrap_or(false)));
        out.insert("error".into(), self.error.clone().unwrap_or(Value::Null));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(ticket) = self.opening.take() {
            net.serial_open_drop(ticket);
        }
        if let Some(port) = self.port.take() {
            net.serial_close(port);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Serial>("serial")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_decodes_across_reads_and_replaces_as_whatwg() {
        let mut d = Utf8Stream::default();
        assert_eq!(d.decode(&[0x32, 0xc2]), "2");
        assert_eq!(d.decode(&[0xb0, 0x43]), "2°C".get(1..).unwrap());
        assert_eq!(d.decode(&[0x41, 0xff, 0xfe, 0x42, 0xf0, 0x9f]), "A\u{fffd}\u{fffd}B");
        assert_eq!(d.decode(&[0x98, 0x80]), "😀");
        assert_eq!(d.decode(&[0xe2, 0x28, 0xa1]), "\u{fffd}(\u{fffd}");
    }

    #[test]
    fn the_last_units_count_utf16() {
        assert_eq!(last_units("abc", 2), "bc");
        assert_eq!(last_units("a😀", 2), "😀");
        assert_eq!(last_units("a😀", 1), "\u{fffd}");
        assert_eq!(last_units("😀b", 2), "\u{fffd}b");
        assert_eq!(take_lines("a\r\nb\n\rc"), (vec!["a".into(), "b".into()], "\rc".into()));
    }
}
