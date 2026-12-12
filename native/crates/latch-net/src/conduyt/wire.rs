//! The CONDUYT wire format as conduyt-js 1.0 writes and reads it (`core/wire.js`, `cobs.js`,
//! `crc8.js`, `hello.js`): a packet is `"CD"`, version, type, sequence, payload length (LE),
//! payload and a CRC-8 over version..payload; on serial each is COBS-encoded and ends in `0x00`.
//!
//! Ported from the JavaScript rather than taken from the `conduyt` crate: the replay checks the
//! bytes the host writes against the JS SDK's, so its edge cases (a COBS block ending a packet
//! exactly at 254 bytes, how a short HELLO reads) are the ones to match.

pub const VERSION: u8 = 0x01;
const MAGIC: [u8; 2] = [0x43, 0x44];
const HEADER_SIZE: usize = 8;

/// Host → device commands (`CMD`).
pub mod cmd {
    pub const PING: u8 = 0x01;
    pub const HELLO: u8 = 0x02;
    pub const PIN_MODE: u8 = 0x10;
    pub const PIN_WRITE: u8 = 0x11;
    pub const PIN_READ: u8 = 0x12;
    pub const MOD_CMD: u8 = 0x40;
    pub const DS_WRITE: u8 = 0x60;
    pub const DS_READ: u8 = 0x61;
}

/// Device → host events (`EVT`).
pub mod evt {
    pub const PONG: u8 = 0x80;
    pub const HELLO_RESP: u8 = 0x81;
    pub const ACK: u8 = 0x82;
    pub const NAK: u8 = 0x83;
    pub const PIN_READ_RESP: u8 = 0x91;
    pub const I2C_READ_RESP: u8 = 0xa0;
    pub const SPI_XFER_RESP: u8 = 0xb0;
    pub const MOD_EVENT: u8 = 0xc0;
    pub const MOD_RESP: u8 = 0xc1;
    pub const DS_EVENT: u8 = 0xd1;
    pub const DS_READ_RESP: u8 = 0xd2;
}

/// `ERR_NAMES`: a NAK's code as its name.
pub fn err_name(code: u8) -> Option<&'static str> {
    Some(match code {
        0x01 => "UNKNOWN_TYPE",
        0x02 => "CRC_MISMATCH",
        0x03 => "PAYLOAD_TOO_LARGE",
        0x04 => "INVALID_PIN",
        0x05 => "PIN_MODE_UNSUPPORTED",
        0x06 => "I2C_NOT_AVAILABLE",
        0x07 => "I2C_NACK",
        0x08 => "MODULE_NOT_LOADED",
        0x09 => "UNKNOWN_MODULE_CMD",
        0x0a => "MODULE_BUSY",
        0x0b => "SUB_LIMIT_REACHED",
        0x0c => "OUT_OF_MEMORY",
        0x0d => "UNKNOWN_DATASTREAM",
        0x0e => "DATASTREAM_READONLY",
        0x0f => "OTA_INVALID",
        0x10 => "VERSION_MISMATCH",
        _ => return None,
    })
}

/// CRC-8, polynomial 0x31, from 0 (the SDK's table).
pub fn crc8(data: &[u8]) -> u8 {
    data.iter().fold(0u8, |crc, &b| {
        let mut c = crc ^ b;
        for _ in 0..8 {
            c = if c & 0x80 != 0 { (c << 1) ^ 0x31 } else { c << 1 };
        }
        c
    })
}

/// `cobsEncode`.
pub fn cobs_encode(src: &[u8]) -> Vec<u8> {
    if src.is_empty() {
        return vec![0x01];
    }
    let mut dst = vec![0u8; src.len() + src.len().div_ceil(254) + 1];
    let mut write = 1;
    let mut code_at = 0;
    let mut code = 1u8;
    for &b in src {
        if b == 0 {
            dst[code_at] = code;
            code_at = write;
            write += 1;
            code = 1;
        } else {
            dst[write] = b;
            write += 1;
            code += 1;
            if code == 0xff {
                dst[code_at] = code;
                code_at = write;
                write += 1;
                code = 1;
            }
        }
    }
    dst[code_at] = code;
    dst.truncate(write);
    dst
}

/// `cobsDecode`: `None` where the SDK returns null.
pub fn cobs_decode(src: &[u8]) -> Option<Vec<u8>> {
    if src.is_empty() {
        return None;
    }
    let mut dst = Vec::with_capacity(src.len());
    let mut i = 0;
    while i < src.len() {
        let code = src[i];
        i += 1;
        if code == 0 {
            return None;
        }
        let count = usize::from(code - 1);
        if i + count > src.len() {
            return None;
        }
        dst.extend_from_slice(&src[i..i + count]);
        i += count;
        if code < 0xff && i < src.len() {
            dst.push(0);
        }
    }
    Some(dst)
}

/// `wireEncode(makePacket(type, seq, payload))`.
pub fn encode(ty: u8, seq: u8, payload: &[u8]) -> Vec<u8> {
    let len = payload.len();
    let mut buf = Vec::with_capacity(HEADER_SIZE + len);
    buf.extend_from_slice(&MAGIC);
    buf.extend_from_slice(&[VERSION, ty, seq, (len & 0xff) as u8, ((len >> 8) & 0xff) as u8]);
    buf.extend_from_slice(payload);
    let crc = crc8(&buf[2..7 + len]);
    buf.push(crc);
    buf
}

/// What `_sendCommand` writes on a serial link: the packet, COBS-encoded, then `0x00`.
pub fn frame(ty: u8, seq: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = cobs_encode(&encode(ty, seq, payload));
    out.push(0);
    out
}

#[derive(Debug, Clone, PartialEq)]
pub struct Packet {
    pub ty: u8,
    pub seq: u8,
    pub payload: Vec<u8>,
}

/// `wireDecode`: `None` where it throws (the device ignores such a packet).
pub fn decode(buf: &[u8]) -> Option<Packet> {
    if buf.len() < HEADER_SIZE || buf[..2] != MAGIC || buf[2] != VERSION {
        return None;
    }
    let len = usize::from(buf[5]) | (usize::from(buf[6]) << 8);
    if buf.len() < HEADER_SIZE + len || crc8(&buf[2..7 + len]) != buf[7 + len] {
        return None;
    }
    Some(Packet { ty: buf[3], seq: buf[4], payload: buf[7..7 + len].to_vec() })
}

/// The serial receive side of `ConduytDevice`: bytes in, whole packets out (`_onRawReceive`).
#[derive(Default)]
pub struct Receiver {
    buf: Vec<u8>,
}

impl Receiver {
    pub fn feed(&mut self, raw: &[u8]) -> Vec<Packet> {
        let mut out = Vec::new();
        for &b in raw {
            if b != 0 {
                self.buf.push(b);
            } else if !self.buf.is_empty() {
                let data = std::mem::take(&mut self.buf);
                if let Some(p) = cobs_decode(&data).and_then(|d| decode(&d)) {
                    out.push(p);
                }
            }
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Module {
    pub id: u8,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Datastream {
    pub index: usize,
    pub name: String,
    pub ty: u8,
    pub unit: String,
    pub writable: bool,
}

/// What `parseHelloResp` keeps that the nodes read.
#[derive(Debug, Clone, PartialEq)]
pub struct Hello {
    pub firmware: String,
    pub version: [u8; 3],
    /// Each pin's capability bits, pin 0 first.
    pub pins: Vec<u8>,
    pub modules: Vec<Module>,
    pub datastreams: Vec<Datastream>,
}

/// V8's words when a `DataView` read runs past the end.
const PAST_END: &str = "Offset is outside the bounds of the DataView";

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn u8(&mut self) -> Result<u8, String> {
        let v = *self.b.get(self.at).ok_or(PAST_END)?;
        self.at += 1;
        Ok(v)
    }

    /// `readFixedString`: `len` bytes (a `Uint8Array` over them, which V8 refuses past the end), up to the first 0, as `TextDecoder` reads UTF-8.
    fn fixed(&mut self, len: usize) -> Result<String, String> {
        let Some(bytes) = self.b.get(self.at..self.at + len) else {
            return Err(format!("Invalid typed array length: {len}"));
        };
        self.at += len;
        let end = bytes.iter().position(|&b| b == 0).unwrap_or(len);
        Ok(text_decode(&bytes[..end]))
    }

    fn skip(&mut self, n: usize) -> Result<(), String> {
        if self.at + n > self.b.len() {
            return Err(format!("Invalid typed array length: {n}"));
        }
        self.at += n;
        Ok(())
    }
}

/// `parseHelloResp`, or the message of the `RangeError` it throws on a short payload.
pub fn parse_hello(payload: &[u8]) -> Result<Hello, String> {
    let mut r = Reader { b: payload, at: 0 };
    let firmware = r.fixed(16)?;
    let version = [r.u8()?, r.u8()?, r.u8()?];
    r.skip(8)?; // the MCU id
    r.u8()?; // OTA
    let pin_count = r.u8()?;
    let pins = (0..pin_count).map(|_| r.u8()).collect::<Result<Vec<_>, _>>()?;
    r.u8()?; // I2C buses
    r.u8()?; // SPI buses
    r.u8()?; // UARTs
    r.u8()?; // max payload, two bytes
    r.u8()?;
    let mut modules = Vec::new();
    for _ in 0..r.u8()? {
        let id = r.u8()?;
        let name = r.fixed(8)?;
        r.u8()?;
        r.u8()?;
        let n = r.u8()?;
        for _ in 0..n {
            r.u8()?;
        }
        modules.push(Module { id, name });
    }
    let mut datastreams = Vec::new();
    for index in 0..usize::from(r.u8()?) {
        let name = r.fixed(16)?;
        let ty = r.u8()?;
        let unit = r.fixed(8)?;
        let writable = r.u8()? == 1;
        r.u8()?; // pin
        r.u8()?; // retain
        datastreams.push(Datastream { index, name, ty, unit, writable });
    }
    Ok(Hello { firmware, version, pins, modules, datastreams })
}

/// `new TextDecoder().decode(bytes)`: UTF-8, bad sequences replaced, a leading byte order mark
/// dropped.
pub fn text_decode(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    s.strip_prefix('\u{FEFF}').unwrap_or(&s).to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_matches_the_sdk_table() {
        // The SDK's table: entries 1, 2, 255.
        assert_eq!(crc8(&[1]), 0x31);
        assert_eq!(crc8(&[2]), 0x62);
        assert_eq!(crc8(&[0xff]), 0xac);
    }

    #[test]
    fn cobs_round_trips_and_splits_long_runs() {
        assert_eq!(cobs_encode(&[]), [1]);
        assert_eq!(cobs_encode(&[0]), [1, 1]);
        assert_eq!(cobs_encode(&[0x11, 0, 0x22]), [2, 0x11, 2, 0x22]);
        let run: Vec<u8> = (1..=254).collect();
        let enc = cobs_encode(&run);
        assert_eq!(enc.len(), 256);
        assert_eq!((enc[0], enc[255]), (0xff, 1));
        for src in [vec![0u8, 0, 0], run.clone(), [run.clone(), vec![0, 5]].concat()] {
            assert_eq!(cobs_decode(&cobs_encode(&src)).unwrap(), src);
        }
        assert_eq!(cobs_decode(&[3, 1]), None);
    }

    #[test]
    fn a_framed_packet_comes_back_whole() {
        let mut rx = Receiver::default();
        let bytes = frame(evt::ACK, 7, &[0, 1, 2]);
        let (a, b) = bytes.split_at(4);
        assert!(rx.feed(a).is_empty());
        assert_eq!(rx.feed(b), [Packet { ty: evt::ACK, seq: 7, payload: vec![0, 1, 2] }]);
        let mut bad = encode(evt::ACK, 1, &[]);
        bad[7] ^= 1;
        assert_eq!(decode(&bad), None);
    }

    #[test]
    fn a_short_hello_fails_as_v8_reads_it() {
        assert_eq!(parse_hello(&[0; 10]), Err("Invalid typed array length: 16".into()));
        assert_eq!(parse_hello(&[0; 19]), Err("Invalid typed array length: 8".into()));
        assert_eq!(parse_hello(&[0; 27]), Err(PAST_END.into()));
    }
}
