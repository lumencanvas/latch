//! The CLASP wire codec as `@clasp-to/core` 4.4.0 has it (`dist/index.js`: `encodeMessage`,
//! `decode`), byte for byte, with its edges:
//!
//! - The encoder writes into a buffer sized from an estimate (`estimateMessageSize`: strings
//!   counted in UTF-16 units, a bundle as if empty, at least 4096 bytes) and throws the engine's
//!   `RangeError` when a write passes its end; a payload over 65535 bytes throws too.
//! - Timestamps go through `BigInt()`, which refuses fractions, `NaN` and words.
//! - Numbers always go as f64; `undefined` as null with no data.
//! - Decoding reads each message through a view the size of that message, but strings and bytes
//!   through the whole payload, so a string inside a bundled message can run into the next one.
//!   Text drops a leading BOM and replaces bad UTF-8 (`TextDecoder`). Map keys land as
//!   `obj[key] = value` does: `__proto__` swaps the prototype rather than adding a key.
//! - A payload starting like a MessagePack map is the legacy encoding (`@msgpack/msgpack`), not
//!   ported: it fails to decode here.
//!
//! Messages decode to the objects the library builds (same keys, same order, `undefined` where it
//! leaves a field unset), so the client acts on exactly what the browser's does.

use latch_value::number::{number_to_string, to_js_string};
use latch_value::{Map, Value, jsstr, object};
use std::sync::Arc;

pub const MAGIC: u8 = 83;

/// A message the client sends, as the library builds it. Fields keep their values as given (an
/// address wired a number stays a number: the estimate skips what isn't a string, the text is
/// `String(x)`). `None` is a key the message doesn't have.
#[derive(Clone, Debug)]
pub enum Out {
    /// `features`: the names the HELLO lists (an array of strings).
    Hello {
        name: Value,
        token: Value,
        features: Value,
    },
    Subscribe {
        id: u32,
        pattern: Value,
    },
    Unsubscribe {
        id: u32,
    },
    Set {
        address: Value,
        value: Value,
    },
    /// `correlationId`: sent only to a router whose WELCOME listed `getid`.
    Get {
        address: Value,
        correlation: Option<u32>,
    },
    /// `signal: "event"`; `payload` and `timestamp` keys present or not.
    Event {
        address: Value,
        payload: Option<Value>,
        timestamp: Option<Value>,
    },
    /// `signal: "stream"`.
    Stream {
        address: Value,
        value: Value,
        timestamp: Value,
    },
    /// `timestamp`: `Undefined` for none.
    Bundle {
        timestamp: Value,
        messages: Vec<Out>,
    },
    Pong,
}

// ---------------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------------

const DATAVIEW_OOB: &str = "Offset is outside the bounds of the DataView";
const SET_OOB: &str = "offset is out of bounds";

/// The fixed-size buffer the library encodes into.
struct Writer {
    buf: Vec<u8>,
    cap: usize,
}

impl Writer {
    fn new(cap: usize) -> Self {
        Self { buf: Vec::new(), cap }
    }
    /// A `DataView` setter.
    fn put(&mut self, bytes: &[u8]) -> Result<(), String> {
        if self.buf.len() + bytes.len() > self.cap {
            return Err(DATAVIEW_OOB.into());
        }
        self.buf.extend_from_slice(bytes);
        Ok(())
    }
    /// `new Uint8Array(buffer).set(bytes, offset)`.
    fn copy(&mut self, bytes: &[u8]) -> Result<(), String> {
        if self.buf.len() + bytes.len() > self.cap {
            return Err(SET_OOB.into());
        }
        self.buf.extend_from_slice(bytes);
        Ok(())
    }
    fn u8(&mut self, b: u8) -> Result<(), String> {
        self.put(&[b])
    }
    fn u16(&mut self, n: u16) -> Result<(), String> {
        self.put(&n.to_be_bytes())
    }
    fn u32(&mut self, n: u32) -> Result<(), String> {
        self.put(&n.to_be_bytes())
    }
    fn u64(&mut self, n: u64) -> Result<(), String> {
        self.put(&n.to_be_bytes())
    }
    fn f64(&mut self, n: f64) -> Result<(), String> {
        self.put(&n.to_be_bytes())
    }
    /// `encodeString`: the UTF-8 length as a u16 (wrapping, as `setUint16` does), then the bytes.
    fn str(&mut self, v: &Value) -> Result<(), String> {
        let s = text(v);
        self.u16(s.len() as u16)?;
        self.copy(s.as_bytes())
    }
}

/// What `TextEncoder.encode(x)` encodes: `String(x)`, or "" for `undefined` (the default).
fn text(v: &Value) -> String {
    match v {
        Value::Undefined => String::new(),
        Value::Str(s) => s.clone(),
        v => to_js_string(v),
    }
}

/// `typeof x === "string"`, then `x.length`.
fn str_units(v: &Value) -> Option<usize> {
    match v {
        Value::Str(s) => Some(jsstr::len(s)),
        _ => None,
    }
}

const VAL_NULL: u8 = 0;
const VAL_BOOL: u8 = 1;
const VAL_F64: u8 = 7;
const VAL_STRING: u8 = 8;
const VAL_BYTES: u8 = 9;
const VAL_ARRAY: u8 = 10;
const VAL_MAP: u8 = 11;

fn value_type(v: &Value) -> u8 {
    match v {
        Value::Undefined | Value::Null => VAL_NULL,
        Value::Bool(_) => VAL_BOOL,
        Value::Num(_) => VAL_F64,
        Value::Str(_) => VAL_STRING,
        Value::Bytes(_) => VAL_BYTES,
        Value::Array(_) => VAL_ARRAY,
        Value::Object(_) | Value::Opaque(_) | Value::F32(_) | Value::Blob(_) => VAL_MAP,
    }
}

fn value_data(w: &mut Writer, v: &Value) -> Result<(), String> {
    match v {
        Value::Undefined | Value::Null => Ok(()),
        Value::Bool(b) => w.u8(u8::from(*b)),
        Value::Num(n) => w.f64(*n),
        Value::Str(_) => w.str(v),
        Value::Bytes(b) => {
            w.u16(b.len() as u16)?;
            w.copy(b)
        }
        Value::Array(items) => {
            w.u16(items.len() as u16)?;
            for item in items.iter() {
                w.u8(value_type(item))?;
                value_data(w, item)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            w.u16(map.len() as u16)?;
            for (k, item) in map.iter() {
                w.str(&Value::Str(k.clone()))?;
                w.u8(value_type(item))?;
                value_data(w, item)?;
            }
            Ok(())
        }
        // Something the native side can't hold, or a Blob: no own keys it could list.
        Value::Opaque(_) | Value::Blob(_) => w.u16(0),
        // A Float32Array is an object: its index keys, each number a float64.
        Value::F32(_) => value_data(w, &f32_map(v)),
    }
}

/// `estimateValueSize`.
fn value_size(v: &Value) -> usize {
    match v {
        Value::Undefined | Value::Null => 1,
        Value::Bool(_) => 2,
        Value::Num(_) => 9,
        Value::Str(s) => jsstr::len(s) + 4,
        Value::Bytes(b) => b.len() + 4,
        Value::Array(items) => 4 + items.iter().map(|i| value_size(i) + 1).sum::<usize>(),
        Value::Object(map) => 4 + map.iter().map(|(k, i)| jsstr::len(k) + 4 + value_size(i) + 1).sum::<usize>(),
        Value::Opaque(_) | Value::Blob(_) => 4,
        Value::F32(_) => value_size(&f32_map(v)),
    }
}

/// A `Float32Array` as `Object.entries` lists it.
fn f32_map(v: &Value) -> Value {
    match v {
        Value::F32(f) => {
            Value::object(f.iter().enumerate().map(|(i, x)| (i.to_string(), Value::Num(f64::from(*x)))).collect())
        }
        other => other.clone(),
    }
}

/// `estimateMessageSize`: the bytes the encoder allocates.
fn estimate(m: &Out) -> usize {
    let mut size = 64;
    let address = |a: &Value| str_units(a).map_or(0, |n| n + 4);
    match m {
        Out::Subscribe { pattern, .. } => size += address(pattern),
        Out::Set { address: a, value } => size += address(a) + value_size(value),
        Out::Get { address: a, .. } => size += address(a),
        Out::Event { address: a, payload, .. } => size += address(a) + payload.as_ref().map_or(0, value_size),
        Out::Stream { address: a, value, .. } => size += address(a) + value_size(value),
        Out::Hello { .. } | Out::Unsubscribe { .. } | Out::Bundle { .. } | Out::Pong => {}
    }
    (size * 2).max(4096)
}

/// `BigInt(x)` then `setBigUint64` (which keeps it modulo 2^64), with the engine's errors.
pub fn to_u64_bigint(v: &Value) -> Result<u64, String> {
    match v {
        Value::Undefined => Err("Cannot convert undefined to a BigInt".into()),
        Value::Null => Err("Cannot convert null to a BigInt".into()),
        Value::Bool(b) => Ok(u64::from(*b)),
        Value::Num(n) => {
            if !n.is_finite() || n.fract() != 0.0 {
                return Err(format!(
                    "The number {} cannot be converted to a BigInt because it is not an integer",
                    number_to_string(*n)
                ));
            }
            Ok(wrap_integer(*n))
        }
        other => {
            let s = to_js_string(other);
            string_to_bigint(&s).ok_or_else(|| format!("Cannot convert {s} to a BigInt"))
        }
    }
}

/// An integral f64 modulo 2^64.
fn wrap_integer(n: f64) -> u64 {
    let m = n.abs() % 18_446_744_073_709_551_616.0;
    let u = m as u64;
    if n < 0.0 { u.wrapping_neg() } else { u }
}

/// `StringToBigInt`, modulo 2^64; `None` where it's a SyntaxError.
fn string_to_bigint(s: &str) -> Option<u64> {
    let t = latch_value::number::js_trim(s);
    if t.is_empty() {
        return Some(0);
    }
    let lower = |p: &str| t.len() > 2 && t[..2].eq_ignore_ascii_case(p);
    let (radix, digits, negative) = if lower("0x") {
        (16, &t[2..], false)
    } else if lower("0o") {
        (8, &t[2..], false)
    } else if lower("0b") {
        (2, &t[2..], false)
    } else if let Some(d) = t.strip_prefix('-') {
        (10, d, true)
    } else {
        (10, t.strip_prefix('+').unwrap_or(t), false)
    };
    if digits.is_empty() {
        return None;
    }
    let mut n: u64 = 0;
    for c in digits.chars() {
        let d = c.to_digit(radix)?;
        n = n.wrapping_mul(u64::from(radix)).wrapping_add(u64::from(d));
    }
    Some(if negative { n.wrapping_neg() } else { n })
}

fn payload(w: &mut Writer, m: &Out) -> Result<(), String> {
    match m {
        Out::Hello { name, token, features } => {
            w.u8(1)?;
            w.u8(1)?;
            w.u8(feature_bits(features, HELLO_FEATURES))?;
            w.str(name)?;
            if token.truthy() { w.str(token) } else { w.u16(0) }
        }
        Out::Subscribe { id, pattern } => {
            w.u8(16)?;
            w.u32(*id)?;
            w.str(pattern)?;
            w.u8(255)?;
            w.u8(0)
        }
        Out::Unsubscribe { id } => {
            w.u8(17)?;
            w.u32(*id)
        }
        Out::Set { address, value } => {
            w.u8(33)?;
            w.u8(value_type(value) & 15)?;
            w.str(address)?;
            value_data(w, value)
        }
        Out::Get { address, correlation } => {
            w.u8(34)?;
            w.str(address)?;
            // `encodeCorrelation`: `[flags = 1][id:u32]` only when there is an id.
            if let Some(id) = correlation {
                w.u8(1)?;
                w.u32(*id)?;
            }
            Ok(())
        }
        Out::Event { address, payload, timestamp } => {
            publish(w, 1, address, None, payload.as_ref(), timestamp.as_ref())
        }
        Out::Stream { address, value, timestamp } => publish(w, 2, address, Some(value), None, Some(timestamp)),
        Out::Bundle { timestamp, messages } => {
            w.u8(48)?;
            let has_ts = !matches!(timestamp, Value::Undefined);
            w.u8(if has_ts { 128 } else { 0 })?;
            w.u16(messages.len() as u16)?;
            if has_ts {
                w.u64(to_u64_bigint(timestamp)?)?;
            }
            for inner in messages {
                let bytes = binary(inner)?;
                w.u16(bytes.len() as u16)?;
                w.copy(&bytes)?;
            }
            Ok(())
        }
        Out::Pong => w.u8(66),
    }
}

/// `encodePublish` for the signals the client sends (phase "start", no id, samples or rate).
fn publish(
    w: &mut Writer,
    signal: u8,
    address: &Value,
    value: Option<&Value>,
    payload: Option<&Value>,
    timestamp: Option<&Value>,
) -> Result<(), String> {
    let has_ts = timestamp.is_some_and(|t| !matches!(t, Value::Undefined));
    w.u8(32)?;
    w.u8(((signal & 7) << 5) | if has_ts { 16 } else { 0 })?;
    w.str(address)?;
    let given = value.filter(|v| !matches!(v, Value::Undefined)).or(payload.filter(|v| !matches!(v, Value::Undefined)));
    match given {
        Some(v) => {
            w.u8(1)?;
            w.u8(value_type(v))?;
            value_data(w, v)?;
        }
        None => w.u8(0)?,
    }
    if has_ts && let Some(t) = timestamp {
        w.u64(to_u64_bigint(t)?)?;
    }
    Ok(())
}

/// `encodeMessageBinary`.
fn binary(m: &Out) -> Result<Vec<u8>, String> {
    let mut w = Writer::new(estimate(m));
    payload(&mut w, m)?;
    Ok(w.buf)
}

/// `encodeMessage(message, { qos })`: the frame the client hands its socket, or what it threw.
pub fn encode(m: &Out, qos: u8) -> Result<Vec<u8>, String> {
    let body = binary(m)?;
    if body.len() > 65535 {
        return Err(format!("Payload too large: {} bytes (max 65535)", body.len()));
    }
    let mut frame = Vec::with_capacity(body.len() + 4);
    frame.push(MAGIC);
    frame.push(((qos & 3) << 6) | 1);
    frame.extend_from_slice(&(body.len() as u16).to_be_bytes());
    frame.extend_from_slice(&body);
    Ok(frame)
}

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

/// A message's view of the payload: numbers read inside `start..end`, strings and bytes up to the
/// payload's end.
struct Reader<'a> {
    buf: &'a [u8],
    start: usize,
    end: usize,
    at: usize,
    bytes: &'a dyn Fn(&[u8]) -> Value,
}

const BAD: &str = "out of bounds";

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let from = self.start + self.at;
        if from + n > self.end {
            return Err(BAD.into());
        }
        self.at += n;
        Ok(&self.buf[from..from + n])
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_be_bytes(self.take(2)?.try_into().unwrap()))
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn u64(&mut self) -> Result<u64, String> {
        Ok(u64::from_be_bytes(self.take(8)?.try_into().unwrap()))
    }
    fn f64(&mut self) -> Result<f64, String> {
        Ok(f64::from_be_bytes(self.take(8)?.try_into().unwrap()))
    }
    /// `new Uint8Array(view.buffer, view.byteOffset + offset, len)`: bounded by the payload only.
    fn span(&mut self) -> Result<&'a [u8], String> {
        let len = usize::from(self.u16()?);
        let from = self.start + self.at;
        if from + len > self.buf.len() {
            return Err(BAD.into());
        }
        self.at += len;
        Ok(&self.buf[from..from + len])
    }
    /// `decodeString`.
    fn str(&mut self) -> Result<String, String> {
        let s = String::from_utf8_lossy(self.span()?).into_owned();
        Ok(match s.strip_prefix('\u{feff}') {
            Some(rest) => rest.to_owned(),
            None => s,
        })
    }
    fn value(&mut self, vtype: u8) -> Result<Value, String> {
        Ok(match vtype {
            0 => Value::Null,
            1 => Value::Bool(self.u8()? != 0),
            2 => Value::Num(f64::from(self.u8()? as i8)),
            3 => Value::Num(f64::from(self.u16()? as i16)),
            4 => Value::Num(f64::from(self.u32()? as i32)),
            5 => Value::Num(self.u64()? as i64 as f64),
            6 => Value::Num(f64::from(f32::from_bits(self.u32()?))),
            7 => Value::Num(self.f64()?),
            8 => Value::Str(self.str()?),
            9 => {
                let b = self.span()?;
                (self.bytes)(b)
            }
            10 => {
                let n = self.u16()?;
                let mut items = Vec::with_capacity(usize::from(n));
                for _ in 0..n {
                    let t = self.u8()?;
                    items.push(self.value(t)?);
                }
                Value::Array(Arc::new(items))
            }
            11 => {
                let n = self.u16()?;
                let mut built = Built::default();
                for _ in 0..n {
                    let key = self.str()?;
                    let t = self.u8()?;
                    let v = self.value(t)?;
                    built.assign(key, v);
                }
                built.finish()
            }
            t => return Err(format!("Unknown value type: 0x{t:x}")),
        })
    }
}

/// A decoded map as `map[key] = value` builds it on `{}`.
#[derive(Default)]
struct Built {
    map: Map,
    /// The prototype `__proto__` last set: its constructor's name.
    proto: Option<String>,
}

impl Built {
    fn assign(&mut self, key: String, v: Value) {
        if key == "__proto__" {
            match &v {
                Value::Null => self.proto = Some("object".into()),
                Value::Array(_) => self.proto = Some("Array".into()),
                Value::Object(_) | Value::Opaque(_) | Value::Bytes(_) => self.proto = Some(constructor_name(&v)),
                _ => {}
            }
            return;
        }
        object::set(&mut self.map, key, v);
    }
    fn finish(self) -> Value {
        match self.proto {
            Some(name) => Value::Opaque(name),
            None => Value::Object(Arc::new(self.map)),
        }
    }
}

/// `(obj).constructor?.name ?? 'object'` for an object used as a prototype.
fn constructor_name(proto: &Value) -> String {
    match proto {
        Value::Object(m) => match m.get("constructor") {
            None => "Object".into(),
            Some(Value::Object(c)) => match c.get("name") {
                Some(Value::Str(s)) => s.clone(),
                Some(Value::Undefined | Value::Null) | None => "object".into(),
                // `name` of another kind isn't a string: `??` keeps it (the recorder writes it).
                Some(other) => to_js_string(other),
            },
            // `.name` of a primitive or array is undefined.
            Some(_) => "object".into(),
        },
        Value::Opaque(name) => name.clone(),
        Value::Bytes(_) => "Uint8Array".into(),
        _ => "object".into(),
    }
}

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        object::set(&mut m, k.to_owned(), v);
    }
    Value::Object(Arc::new(m))
}

fn num(n: impl Into<f64>) -> Value {
    Value::Num(n.into())
}

fn s(x: &str) -> Value {
    Value::Str(x.to_owned())
}

fn signal_name(code: u8) -> &'static str {
    match code {
        0 => "param",
        2 => "stream",
        3 => "gesture",
        4 => "timeline",
        _ => "event",
    }
}

fn phase_name(code: u8) -> &'static str {
    match code {
        1 => "move",
        2 => "end",
        3 => "cancel",
        _ => "start",
    }
}

/// `feature-bits.ts`: the signals, then what a HELLO asks for or a WELCOME offers.
const HELLO_FEATURES: &[(&str, u8)] =
    &[("param", 128), ("event", 64), ("stream", 32), ("gesture", 16), ("timeline", 8), ("noack", 2), ("notfound", 1)];
const WELCOME_FEATURES: &[(&str, u8)] =
    &[("param", 128), ("event", 64), ("stream", 32), ("gesture", 16), ("timeline", 8), ("resume", 2), ("getid", 1)];

/// `featureBits(features, table)`: `features.includes(name)` for each.
fn feature_bits(features: &Value, table: &[(&str, u8)]) -> u8 {
    let has =
        |name: &str| matches!(features, Value::Array(f) if f.iter().any(|x| matches!(x, Value::Str(s) if s == name)));
    table.iter().filter(|(name, _)| has(name)).fold(0, |bits, (_, bit)| bits | bit)
}

/// `featureNames(bits, table)`, in the table's order.
fn features(flags: u8, table: &[(&str, u8)]) -> Value {
    Value::Array(Arc::new(table.iter().filter(|(_, b)| flags & b != 0).map(|(n, _)| s(n)).collect()))
}

/// `withCorrelation(message, view, offset)`: past the end, nothing; else a flags byte and, with
/// bit 0, the id (a read past the view throws, as `getUint32` does).
fn correlation(r: &mut Reader) -> Result<Option<Value>, String> {
    if r.start + r.at >= r.end {
        return Ok(None);
    }
    if r.u8()? & 1 == 0 {
        return Ok(None);
    }
    Ok(Some(num(r.u32()?)))
}

/// `{ ...message, correlationId }` when there is one.
fn with_correlation(mut pairs: Vec<(&str, Value)>, id: Option<Value>) -> Value {
    if let Some(id) = id {
        pairs.push(("correlationId", id));
    }
    obj(pairs)
}

fn u64_num(n: u64) -> Value {
    Value::Num(n as f64)
}

/// `decodePublish`: a PUBLISH after its type byte, as PUBLISH and LOGGED carry it.
fn publish_body(r: &mut Reader) -> Result<Value, String> {
    let flags = r.u8()?;
    let address = r.str()?;
    let indicator = r.u8()?;
    let (mut value, mut samples) = (Value::Undefined, Value::Undefined);
    if indicator == 1 {
        let vt = r.u8()?;
        value = r.value(vt)?;
    } else if indicator == 2 {
        let count = r.u16()?;
        let mut out = Vec::new();
        for _ in 0..count {
            out.push(num(r.f64()?));
        }
        samples = Value::Array(Arc::new(out));
    }
    let timestamp = if flags & 16 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
    let id = if flags & 8 != 0 { num(r.u32()?) } else { Value::Undefined };
    let rate = if r.start + r.at + 4 <= r.end { num(r.u32()?) } else { Value::Undefined };
    Ok(obj(vec![
        ("type", s("PUBLISH")),
        ("address", Value::Str(address)),
        ("signal", s(signal_name((flags >> 5) & 7))),
        ("value", value),
        ("payload", Value::Undefined),
        ("samples", samples),
        ("rate", rate),
        ("id", id),
        ("phase", s(phase_name(flags & 7))),
        ("timestamp", timestamp),
    ]))
}

/// `decodeV3Binary` over `r`'s view.
fn message(r: &mut Reader) -> Result<Value, String> {
    let t = r.u8()?;
    Ok(match t {
        1 => {
            let version = r.u8()?;
            let f = r.u8()?;
            let name = r.str()?;
            let token = r.str()?;
            obj(vec![
                ("type", s("HELLO")),
                ("version", num(version)),
                ("name", Value::Str(name)),
                ("features", features(f, HELLO_FEATURES)),
                ("token", if token.is_empty() { Value::Undefined } else { Value::Str(token) }),
            ])
        }
        2 => {
            let version = r.u8()?;
            let f = r.u8()?;
            let time = r.u64()?;
            let session = r.str()?;
            let name = r.str()?;
            let token = r.str()?;
            obj(vec![
                ("type", s("WELCOME")),
                ("version", num(version)),
                ("session", Value::Str(session)),
                ("name", Value::Str(name)),
                ("features", features(f, WELCOME_FEATURES)),
                ("time", u64_num(time)),
                ("token", if token.is_empty() { Value::Undefined } else { Value::Str(token) }),
            ])
        }
        3 => {
            let namespace = r.str()?;
            let count = r.u16()?;
            let mut signals = Vec::new();
            for _ in 0..count {
                let address = r.str()?;
                let sig = r.u8()?;
                let flags = r.u8()?;
                let datatype = if flags & 1 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
                let access = if flags & 2 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
                let meta = if flags & 4 != 0 {
                    let mf = r.u8()?;
                    let mut m = Map::new();
                    if mf & 1 != 0 {
                        object::set(&mut m, "unit".into(), Value::Str(r.str()?));
                    }
                    if mf & 2 != 0 {
                        let lo = r.f64()?;
                        let hi = r.f64()?;
                        object::set(&mut m, "range".into(), Value::Array(Arc::new(vec![num(lo), num(hi)])));
                    }
                    if mf & 4 != 0 {
                        let vt = r.u8()?;
                        let v = r.value(vt)?;
                        object::set(&mut m, "default".into(), v);
                    }
                    if mf & 8 != 0 {
                        object::set(&mut m, "description".into(), Value::Str(r.str()?));
                    }
                    Value::Object(Arc::new(m))
                } else {
                    Value::Undefined
                };
                signals.push(obj(vec![
                    ("address", Value::Str(address)),
                    ("type", s(signal_name(sig))),
                    ("datatype", datatype),
                    ("access", access),
                    ("meta", meta),
                ]));
            }
            obj(vec![
                ("type", s("ANNOUNCE")),
                ("namespace", Value::Str(namespace)),
                ("signals", Value::Array(Arc::new(signals))),
            ])
        }
        16 => {
            let id = r.u32()?;
            let pattern = r.str()?;
            let mask = r.u8()?;
            let mut types = Vec::new();
            if mask != 255 {
                for (b, n) in [(1, "param"), (2, "event"), (4, "stream"), (8, "gesture"), (16, "timeline")] {
                    if mask & b != 0 {
                        types.push(s(n));
                    }
                }
            }
            let of = r.u8()?;
            let options = if of != 0 {
                let mut m = Map::new();
                if of & 1 != 0 {
                    object::set(&mut m, "maxRate".into(), num(r.u32()?));
                }
                if of & 2 != 0 {
                    object::set(&mut m, "epsilon".into(), num(r.f64()?));
                }
                if of & 4 != 0 {
                    object::set(&mut m, "history".into(), num(r.u32()?));
                }
                if of & 8 != 0 {
                    object::set(&mut m, "window".into(), num(r.u32()?));
                }
                Value::Object(Arc::new(m))
            } else {
                Value::Undefined
            };
            obj(vec![
                ("type", s("SUBSCRIBE")),
                ("id", num(id)),
                ("pattern", Value::Str(pattern)),
                ("types", if types.is_empty() { Value::Undefined } else { Value::Array(Arc::new(types)) }),
                ("options", options),
            ])
        }
        17 => obj(vec![("type", s("UNSUBSCRIBE")), ("id", num(r.u32()?))]),
        32 => publish_body(r)?,
        // `LOGGED` (0x25): a PUBLISH with its place in the router's log.
        37 => {
            let seq = u64_num(r.u64()?);
            obj(vec![("type", s("LOGGED")), ("seq", seq), ("publish", publish_body(r)?)])
        }
        33 => {
            let flags = r.u8()?;
            let address = r.str()?;
            let value = r.value(flags & 15)?;
            let revision = if flags & 128 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
            let (mut ttl, mut absolute) = (Value::Undefined, Value::Undefined);
            if flags & 16 != 0 {
                let raw = r.u32()?;
                if raw == 0 {
                    ttl = num(0);
                } else {
                    ttl = num(raw & 0x7fff_ffff);
                    if raw & 0x8000_0000 != 0 {
                        absolute = Value::Bool(true);
                    }
                }
            }
            let flag = |b: u8| if flags & b != 0 { Value::Bool(true) } else { Value::Undefined };
            obj(vec![
                ("type", s("SET")),
                ("address", Value::Str(address)),
                ("value", value),
                ("revision", revision),
                ("lock", flag(64)),
                ("unlock", flag(32)),
                ("ttl", ttl),
                ("absolute", absolute),
            ])
        }
        34 => {
            let address = Value::Str(r.str()?);
            with_correlation(vec![("type", s("GET")), ("address", address)], correlation(r)?)
        }
        35 => {
            let count = r.u16()?;
            let mut params = Vec::new();
            for _ in 0..count {
                let address = r.str()?;
                let vt = r.u8()?;
                let value = r.value(vt)?;
                let revision = u64_num(r.u64()?);
                let of = r.u8()?;
                let writer = if of & 1 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
                let timestamp = if of & 2 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
                params.push(obj(vec![
                    ("address", Value::Str(address)),
                    ("value", value),
                    ("revision", revision),
                    ("writer", writer),
                    ("timestamp", timestamp),
                ]));
            }
            with_correlation(vec![("type", s("SNAPSHOT")), ("params", Value::Array(Arc::new(params)))], correlation(r)?)
        }
        48 => {
            let flags = r.u8()?;
            let count = r.u16()?;
            let timestamp = if flags & 128 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
            let mut messages = Vec::new();
            for _ in 0..count {
                let len = usize::from(r.u16()?);
                let from = r.start + r.at;
                if from + len > r.buf.len() {
                    return Err(BAD.into());
                }
                let mut inner = Reader { buf: r.buf, start: from, end: from + len, at: 0, bytes: r.bytes };
                messages.push(message(&mut inner)?);
                r.at += len;
            }
            obj(vec![("type", s("BUNDLE")), ("timestamp", timestamp), ("messages", Value::Array(Arc::new(messages)))])
        }
        64 => {
            let flags = r.u8()?;
            let t1 = u64_num(r.u64()?);
            let t2 = if flags & 1 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
            let t3 = if flags & 2 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
            obj(vec![("type", s("SYNC")), ("t1", t1), ("t2", t2), ("t3", t3)])
        }
        65 => obj(vec![("type", s("PING"))]),
        66 => obj(vec![("type", s("PONG"))]),
        80 => {
            let flags = r.u8()?;
            let address = if flags & 1 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
            let revision = if flags & 2 != 0 { u64_num(r.u64()?) } else { Value::Undefined };
            let locked = if flags & 4 != 0 { Value::Bool(r.u8()? != 0) } else { Value::Undefined };
            let holder = if flags & 8 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
            let correlation = if flags & 16 != 0 { num(r.u32()?) } else { Value::Undefined };
            obj(vec![
                ("type", s("ACK")),
                ("address", address),
                ("revision", revision),
                ("locked", locked),
                ("holder", holder),
                ("correlationId", correlation),
            ])
        }
        81 => {
            let code = r.u16()?;
            let text = r.str()?;
            let flags = r.u8()?;
            let address = if flags & 1 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
            let correlation = if flags & 2 != 0 { num(r.u32()?) } else { Value::Undefined };
            obj(vec![
                ("type", s("ERROR")),
                ("code", num(code)),
                ("message", Value::Str(text)),
                ("address", address),
                ("correlationId", correlation),
            ])
        }
        96 => obj(vec![("type", s("QUERY")), ("pattern", Value::Str(r.str()?))]),
        97 => {
            let count = r.u16()?;
            let mut signals = Vec::new();
            for _ in 0..count {
                let address = r.str()?;
                let sig = r.u8()?;
                let flags = r.u8()?;
                let datatype = if flags & 1 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
                let access = if flags & 2 != 0 { Value::Str(r.str()?) } else { Value::Undefined };
                signals.push(obj(vec![
                    ("address", Value::Str(address)),
                    ("type", s(signal_name(sig))),
                    ("datatype", datatype),
                    ("access", access),
                ]));
            }
            obj(vec![("type", s("RESULT")), ("signals", Value::Array(Arc::new(signals)))])
        }
        t => return Err(format!("Unknown message type: 0x{t:x}")),
    })
}

/// A bytes value: `new Uint8Array(bytes)`, a copy.
pub fn bytes_value(b: &[u8]) -> Value {
    Value::bytes(b.to_vec())
}

/// `decode(frame)`: the message the client would act on, or why it couldn't be read (the client
/// only logs that). `bytes` builds a bytes value ([`bytes_value`] for the nodes).
pub fn decode_with(data: &[u8], bytes: &dyn Fn(&[u8]) -> Value) -> Result<Value, String> {
    if data.len() < 4 {
        return Err("Frame too small".into());
    }
    if data[0] != MAGIC {
        return Err(format!("Invalid magic byte: 0x{:x}", data[0]));
    }
    let len = usize::from(u16::from_be_bytes([data[2], data[3]]));
    let header = if data[1] & 32 != 0 { 12 } else { 4 };
    if data.len() < header + len {
        return Err("Frame incomplete".into());
    }
    let body = &data[header..header + len];
    let Some(&first) = body.first() else { return Err("Empty message data".into()) };
    if first & 0xf0 == 0x80 || first == 0xde || first == 0xdf {
        return Err("MessagePack payloads (the legacy encoding) are not ported".into());
    }
    message(&mut Reader { buf: body, start: 0, end: body.len(), at: 0, bytes })
}

/// [`decode_with`], bytes as [`bytes_value`].
pub fn decode(data: &[u8]) -> Result<Value, String> {
    decode_with(data, &bytes_value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st(x: &str) -> Value {
        Value::Str(x.into())
    }

    #[test]
    fn a_set_round_trips() {
        let frame = encode(&Out::Set { address: st("/a"), value: Value::Num(2.5) }, 1).unwrap();
        assert_eq!(&frame[..4], &[83, 0x41, 0, 14]);
        let m = decode(&frame).unwrap();
        assert_eq!(object::get(&m, "address").into_owned(), st("/a"));
        assert_eq!(object::get(&m, "value").into_owned(), Value::Num(2.5));
    }

    #[test]
    fn timestamps_go_through_bigint() {
        assert_eq!(to_u64_bigint(&Value::Num(-1.0)), Ok(u64::MAX));
        assert_eq!(to_u64_bigint(&st(" 0x10 ")), Ok(16));
        assert_eq!(to_u64_bigint(&st("")), Ok(0));
        assert!(to_u64_bigint(&st("1.5")).is_err());
        assert!(to_u64_bigint(&st("-0x1")).is_err());
        assert_eq!(
            to_u64_bigint(&Value::Num(0.5)).unwrap_err(),
            "The number 0.5 cannot be converted to a BigInt because it is not an integer"
        );
    }

    /// JS makes the map an empty object of `Uint8Array`'s class, not a `Uint8Array`.
    #[test]
    fn bytes_as_a_prototype_name_the_map_uint8array() {
        let payload =
            [33, 11, 0, 2, b'/', b'v', 0, 1, 0, 9, b'_', b'_', b'p', b'r', b'o', b't', b'o', b'_', b'_', 9, 0, 2, 7, 8];
        let mut frame = vec![MAGIC, 0, 0, payload.len() as u8];
        frame.extend_from_slice(&payload);
        let m = decode_with(&frame, &bytes_value).unwrap();
        assert_eq!(object::get(&m, "value").into_owned(), Value::Opaque("Uint8Array".into()));
    }

    /// `encodeValueData` / `decodeValue` for a `Uint8Array`: BYTES, a u16 length, the bytes.
    #[test]
    fn bytes_go_out_and_come_back_as_bytes() {
        let frame = encode(&Out::Set { address: st("/b"), value: Value::bytes(vec![1, 2, 250]) }, 1).unwrap();
        // SET: the type beside the message type, the data after the address.
        assert_eq!(frame[4..6], [0x21, VAL_BYTES]);
        assert!(frame.ends_with(&[0, 3, 1, 2, 250]), "{frame:?}");
        let m = decode(&frame).unwrap();
        assert_eq!(object::get(&m, "value").into_owned(), Value::bytes(vec![1, 2, 250]));
    }

    #[test]
    fn a_long_non_ascii_string_overflows_the_estimate() {
        let big = Out::Set { address: st("/w"), value: st(&"€".repeat(3000)) };
        assert_eq!(encode(&big, 1).unwrap_err(), SET_OOB);
        assert!(encode(&Out::Set { address: st("/w"), value: st(&"e".repeat(3000)) }, 1).is_ok());
    }
}
