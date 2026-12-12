//! CONDUYT boards: `services/hardware/conduyt.ts` (`openBoard` and its helpers) on conduyt-js's
//! `ConduytDevice` over a serial port, and the nodes under `registry/conduyt/`.
//!
//! The browser's board is promise chains: a queue of commands, each awaiting the board's answer;
//! a 25 ms timer polling the pins being read; a 5 s timeout per command (the SDK's); a close that
//! waits on a zero timer, then for the queue to run dry or 1.5 s. Here the same state machines run
//! on [`Net`]'s serial port and a timer list on the story's clock:
//!
//! - what JavaScript does between frames (timers firing, the port's answers arriving, and the
//!   promise chains they set off) happens at the first CONDUYT node of a frame ([`Conduyt::pump`]):
//!   due timers in time order, their callbacks at their own time; then what they set going; then
//!   each read of the port, with what it set going, in turn;
//! - what a node's executor starts (a command queued) runs when it returns ([`Conduyt::settle`]),
//!   as the microtasks after it would.
//!
//! A job is a run of steps ([`Step`]) built when it starts, as an `async (d) => …` runs up to its
//! first `await`: commands, each awaited, and what the JavaScript does between them.
//!
//! The port is chosen once (the Board node's Choose board…; natively the host's `--serial`) at the
//! Board node's first frame.

mod board;
pub mod board_node;
pub mod capability;
pub mod wire;

pub use board::*;

use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, parse_int};

/// `new Uint8Array([x])[0]`: `ToUint8`.
pub fn u8_of(x: f64) -> u8 {
    if !x.is_finite() { 0 } else { x.trunc().rem_euclid(256.0) as u8 }
}

// ── Errors ──────────────────────────────────────────────────────────────────────────────────────

/// An error a command or the SDK threw, before `describe`.
#[derive(Debug, Clone, PartialEq)]
pub enum JsErr {
    /// `ConduytNAKError`.
    Nak { code: u8, seq: u8 },
    /// `ConduytTimeoutError`.
    Timeout,
    /// `ConduytCapabilityError`, with its message.
    Capability(String),
    /// Anything else, by its message (`ConduytDisconnectedError`, a write failing, an `Error`).
    Plain(String),
}

/// `NAMED_ERRORS`.
fn named_error(name: &str) -> Option<&'static str> {
    Some(match name {
        "INVALID_PIN" => "that pin does not exist on this board",
        "PIN_MODE_UNSUPPORTED" => "that pin cannot do this (check digital, PWM or analog)",
        "MODULE_NOT_LOADED" => "the board firmware has no module for this",
        "UNKNOWN_DATASTREAM" => "the firmware has no datastream by that name",
        _ => return None,
    })
}

/// What `describe` says for a datastream read the firmware refuses.
pub const NO_DATASTREAM_MESSAGE: &str = "the firmware has no datastream by that name";

/// `describe(e, sdk)`: an error the way the nodes show it.
pub fn describe(e: &JsErr) -> String {
    match e {
        JsErr::Nak { code, seq } => {
            let name = wire::err_name(*code).unwrap_or("");
            match named_error(name) {
                Some(m) => m.into(),
                None if !name.is_empty() => format!("the board refused: {name}"),
                None => format!("the board refused: NAK: UNKNOWN_ERROR_0x{code:02x} (code=0x{code:02x}, seq={seq})"),
            }
        }
        JsErr::Timeout => "the board stopped answering (unplugged, or firmware not running?)".into(),
        JsErr::Capability(m) => match m.strip_prefix("Module \"").and_then(|r| r.strip_suffix("\" not found")) {
            Some(name) if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') => {
                format!("the firmware has no {name} module")
            }
            _ => m.clone(),
        },
        JsErr::Plain(m) => m.clone(),
    }
}

// ── Pins ────────────────────────────────────────────────────────────────────────────────────────

/// `pinId(pin)`: a number, or the name upper-cased ("A0").
#[derive(Debug, Clone, PartialEq)]
pub enum PinId {
    Num(f64),
    Name(String),
}

pub fn pin_id(pin: &str) -> PinId {
    let t = latch_value::number::js_trim(pin);
    if !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()) {
        PinId::Num(latch_value::number::string_to_number(t))
    } else {
        PinId::Name(latch_value::jsstr::to_upper(t))
    }
}

/// `d.pin(id)`'s number and whether it reads analog (`"A0"` is analog channel 0), or the error
/// it throws.
fn sdk_pin(id: &PinId) -> Result<(f64, bool), JsErr> {
    match id {
        PinId::Num(n) => Ok((*n, false)),
        PinId::Name(s) => {
            if let Some(d) = s.strip_prefix('A').or_else(|| s.strip_prefix('a'))
                && !d.is_empty()
                && d.bytes().all(|b| b.is_ascii_digit())
            {
                return Ok((parse_int(d, 10.0), true));
            }
            let n = parse_int(s, 10.0);
            if n.is_nan() { Err(JsErr::Plain(format!("Invalid pin: {s}"))) } else { Ok((n, false)) }
        }
    }
}

/// How a watched pin is read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ReadMode {
    Analog,
    Digital,
    Pullup,
}

/// `pinRanges`: "14–19, 26".
pub fn pin_ranges(pins: &[u32]) -> String {
    let mut out = Vec::new();
    let mut i = 0;
    while i < pins.len() {
        let mut j = i;
        while j + 1 < pins.len() && pins[j + 1] == pins[j] + 1 {
            j += 1;
        }
        out.push(if j > i + 1 {
            format!("{}–{}", pins[i], pins[j])
        } else if j == i + 1 {
            format!("{}, {}", pins[i], pins[j])
        } else {
            pins[i].to_string()
        });
        i = j + 1;
    }
    out.join(", ")
}

/// `explainReadError`.
pub fn explain_read_error(message: &str, label: &str, mode: ReadMode, analog_pins: &[u32]) -> String {
    if mode != ReadMode::Analog || analog_pins.is_empty() || message != named_error("PIN_MODE_UNSUPPORTED").unwrap() {
        return message.into();
    }
    let t = latch_value::number::js_trim(label);
    let list = pin_ranges(analog_pins);
    let a = t.strip_prefix(['A', 'a']).filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()));
    match a {
        Some(n) => format!(
            "{} is read as pin {n}, which can't read analog on this board: type the pin's number instead (analog pins: {list})",
            latch_value::jsstr::to_upper(t)
        ),
        None => format!("pin {t} can't read analog on this board (analog pins: {list})"),
    }
}

// ── Values ──────────────────────────────────────────────────────────────────────────────────────

/// `JSON.stringify` of what a channel last sent (`changed`); `undefined` stays apart.
pub fn json_key(v: &Value) -> String {
    latch_value::json::stringify(v).unwrap_or_else(|| "\u{0}undefined".into())
}

/// Bytes per value of each datastream type (bool…float32); strings and bytes vary.
fn ds_size(ty: u8) -> Option<usize> {
    match ty {
        1..=3 => Some(1),
        4 | 5 => Some(2),
        6 | 7 => Some(4),
        _ => None,
    }
}

/// `new Uint8Array(raw)`: a copy.
fn bytes_value(b: &[u8]) -> Value {
    Value::bytes(b.to_vec())
}

/// `decodeDatastream`.
pub fn decode_datastream(ty: u8, index: usize, payload: &[u8]) -> Value {
    let size = ds_size(ty);
    let strip = match size {
        Some(n) => payload.len() == n + 1,
        None => !payload.is_empty() && usize::from(payload[0]) == index,
    };
    let raw = if strip { &payload[1..] } else { payload };
    let need = size.unwrap_or(0);
    if raw.len() < need {
        return match ty {
            // `raw[0]` past the end is undefined, not a throw: `undefined !== 0`, and undefined.
            1 => Value::Bool(true),
            3 => Value::Undefined,
            // A DataView read past the end throws: the bytes are shown.
            _ => bytes_value(raw),
        };
    }
    match ty {
        1 => Value::Bool(raw[0] != 0),
        2 => Value::Num(f64::from(raw[0] as i8)),
        3 => Value::Num(f64::from(raw[0])),
        4 => Value::Num(f64::from(i16::from_le_bytes([raw[0], raw[1]]))),
        5 => Value::Num(f64::from(u16::from_le_bytes([raw[0], raw[1]]))),
        6 => Value::Num(f64::from(i32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]))),
        7 => Value::Num(f64::from(f32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]))),
        8 => Value::Str(wire::text_decode(raw)),
        _ => bytes_value(raw),
    }
}

/// `decodePushedDatastream`: firmware 1.0 sends 8- and 16-bit integers as int32.
pub fn decode_pushed_datastream(ty: u8, index: usize, payload: &[u8]) -> Value {
    // `payload.subarray(1)`: empty for an empty payload.
    let raw = payload.get(1..).unwrap_or(&[]);
    if (2..=6).contains(&ty) && raw.len() == 4 {
        return Value::Num(f64::from(i32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]])));
    }
    decode_datastream(ty, index, payload)
}

/// `stepperArrival`.
pub fn stepper_arrival(payload: &[u8], stepper_id: Option<u8>) -> Option<i32> {
    if payload.len() != 6 || payload[1] != 0x01 {
        return None;
    }
    if payload[0] != 0 && Some(payload[0]) != stepper_id {
        return None;
    }
    Some(i32::from_le_bytes([payload[2], payload[3], payload[4], payload[5]]))
}

/// `moduleReplyData`: the last `size` bytes of a module's reply.
pub fn module_reply_data(reply: &[u8], size: usize) -> Option<&[u8]> {
    (reply.len() >= size).then(|| &reply[reply.len() - size..])
}

/// `toColors`: "#ff8000", [255,128,0], {r,g,b} (0–255, or 0–1) or a list of those.
pub fn to_colors(value: &Value) -> Vec<[f64; 3]> {
    fn one(c: &Value) -> Option<[f64; 3]> {
        match c {
            Value::Str(s) => {
                let t = latch_value::number::js_trim(s);
                let hex = t.strip_prefix('#').unwrap_or(t);
                if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return None;
                }
                let n = u32::from_str_radix(hex, 16).ok()?;
                Some([f64::from((n >> 16) & 255), f64::from((n >> 8) & 255), f64::from(n & 255)])
            }
            Value::Array(a) if a.len() >= 3 => {
                let xs: Vec<f64> =
                    a[..3].iter().map_while(|x| if let Value::Num(n) = x { Some(*n) } else { None }).collect();
                if xs.len() < 3 {
                    return None;
                }
                let k = if xs.iter().all(|x| *x <= 1.0) { 255.0 } else { 1.0 };
                Some([0, 1, 2].map(|i| js_round(js_max(0.0, js_min(255.0, xs[i] * k)))))
            }
            Value::Object(o) if o.contains_key("r") => {
                let get = |k: &str| o.get(k).cloned().unwrap_or(Value::Undefined);
                one(&Value::array(vec![get("r"), get("g"), get("b")]))
            }
            _ => None,
        }
    }
    if let Some(c) = one(value) {
        return vec![c];
    }
    match value {
        Value::Array(a) => a.iter().filter_map(one).collect(),
        _ => Vec::new(),
    }
}

/// Colours as a JavaScript array of arrays.
pub fn colors_value(colors: &[[f64; 3]]) -> Value {
    Value::array(colors.iter().map(|c| Value::array(c.iter().map(|x| Value::Num(*x)).collect())).collect())
}

pub const NODES: &[&[Ported]] = &[board_node::NODES, capability::NODES];

#[cfg(test)]
mod decode_tests {
    use super::*;

    /// `decodeDatastream` / `decodePushedDatastream` where the value is missing or odd.
    #[test]
    fn datastream_values_decode_as_the_browser_does() {
        // An empty bool or uint8: `raw[0]` is undefined (`undefined !== 0` is true).
        assert_eq!(decode_datastream(1, 0, &[]), Value::Bool(true));
        assert_eq!(decode_datastream(3, 0, &[]), Value::Undefined);
        // An empty int8 or int16: DataView throws, the bytes are shown.
        assert_eq!(decode_datastream(2, 0, &[]), Value::bytes(vec![]));
        assert_eq!(decode_datastream(4, 0, &[5]), Value::bytes(vec![5]));
        // A pushed event of one byte: not `size + 1` long, so nothing is stripped. Nothing at all.
        assert_eq!(decode_pushed_datastream(1, 0, &[0]), Value::Bool(false));
        assert_eq!(decode_pushed_datastream(5, 0, &[]), Value::bytes(vec![]));
        // TextDecoder drops a leading byte order mark, and only that one.
        assert_eq!(decode_datastream(8, 9, &[0xef, 0xbb, 0xbf, b'h', b'i']), Value::from("hi"));
        assert_eq!(decode_datastream(8, 9, &[b'h', 0xef, 0xbb, 0xbf]), Value::from("h\u{feff}"));
        // Bytes are a copy of the value, past the index.
        assert_eq!(decode_datastream(9, 2, &[2, 7, 8]), Value::bytes(vec![7, 8]));
    }
}
