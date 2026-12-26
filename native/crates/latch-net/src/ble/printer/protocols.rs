//! The byte languages of cheap Bluetooth thermal printers: services/ble/escpos/printerProtocols.ts,
//! whose comments say where each encoding comes from. Numbers go into bytes as a `Uint8Array`
//! takes them (`ToUint8`: `NaN` is 0, the rest wraps), and the sizes and levels are worked out
//! with JavaScript's `Math` (`NaN` from a Darkness that isn't a number carries through).

use super::escpos::monochrome;
use latch_value::number::{js_max, js_min, js_round, to_int32, to_uint32};

/// The protocols, and their labels as the node's menu and status show them.
pub const PRINTER_PROTOCOLS: [(&str, &str); 6] = [
    ("escpos", "ESC/POS"),
    ("phomemo", "Phomemo (M02, T02)"),
    ("cat", "Cat printer (GB01, GT01, MX, YT)"),
    ("mxw", "Cat printer, MXW01"),
    ("yhk", "YHK / WalkPrint"),
    ("luck", "LuckPrinter (Lujiang rebrands)"),
];

/// One write to the printer, then a pause before the next (LuckPrinter needs them).
#[derive(Debug, Clone, PartialEq)]
pub struct PrintStep {
    pub bytes: Vec<u8>,
    pub wait_ms: Option<f64>,
    /// Write to the printer's data characteristic (the MXW01's AE03) rather than its command one.
    pub data: bool,
}

impl PrintStep {
    fn write(bytes: Vec<u8>) -> PrintStep {
        PrintStep { bytes, wait_ms: None, data: false }
    }

    fn then_wait(bytes: Vec<u8>, ms: f64) -> PrintStep {
        PrintStep { bytes, wait_ms: Some(ms), data: false }
    }
}

/// `JobOptions`, as the node passes them.
#[derive(Debug, Clone)]
pub struct JobOptions<'a> {
    pub mode: &'a str,
    pub threshold: f64,
    /// 1–100: print energy, density or heat, by protocol (`Number(...)`, so maybe `NaN`).
    pub darkness: f64,
    /// Paper to feed after the picture, in text lines (about 24 dots each), as a number.
    pub feed_lines: f64,
    /// ESC/POS over Nordic UART or FFF0: send `DC2 n` density first (ORGBRO X3).
    pub density: bool,
    /// Turn the print over; undoes YHK's own turn.
    pub flip: bool,
}

/// `ToUint8`.
fn byte(x: f64) -> u8 {
    to_uint32(x) as u8
}

/// `x & 0xff` and `(x >> 8) & 0xff`, as bytes.
fn le16(x: f64) -> [u8; 2] {
    let i = to_int32(x);
    [(i & 0xff) as u8, ((i >> 8) & 0xff) as u8]
}

/// `new Uint8Array(len)`: `NaN` is no length. A length past what a typed array may have is an
/// error there; here it is refused before allocating.
fn zeroes(len: f64, fill: u8) -> Result<Vec<u8>, String> {
    let len = if len.is_nan() { 0.0 } else { len.trunc() };
    if !(0.0..=f64::from(u32::MAX)).contains(&len) {
        return Err("Invalid typed array length: ".to_owned() + &latch_value::number::number_to_string(len));
    }
    Ok(vec![fill; len as usize])
}

/// CRC-8 (polynomial 0x07) over a cat-printer packet's payload.
pub fn crc8(data: &[u8]) -> u8 {
    let mut c: u8 = 0;
    for &d in data {
        c ^= d;
        for _ in 0..8 {
            c = if c & 0x80 != 0 { (c << 1) ^ 0x07 } else { c << 1 };
        }
    }
    c
}

fn framed(a: u8, b: u8, cmd: u8, payload: &[u8]) -> Vec<u8> {
    let n = payload.len();
    let mut out = Vec::with_capacity(8 + n);
    out.extend([a, b, cmd, 0, (n & 0xff) as u8, ((n >> 8) & 0xff) as u8]);
    out.extend_from_slice(payload);
    out.extend([crc8(payload), 0xff]);
    out
}

/// A cat printer packet: `51 78 cmd 00 lenL lenH payload crc ff`.
pub fn cat_packet(cmd: u8, payload: &[u8]) -> Vec<u8> {
    framed(0x51, 0x78, cmd, payload)
}

/// An MXW01 control packet: the same frame, `22 21 cmd 00 lenL lenH payload crc ff`.
pub fn mxw_packet(cmd: u8, payload: &[u8]) -> Vec<u8> {
    framed(0x22, 0x21, cmd, payload)
}

const CAT_LATTICE_START: [u8; 11] = [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c];
const CAT_LATTICE_END: [u8; 11] = [0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17];

/// Pack a bitmap (`1` = black) into rows of bytes: MSB-first for ESC/POS (the leftmost dot in bit
/// 7), LSB-first for cat printers; `rot180` turns the picture over (YHK).
pub fn pack_rows(mono: &[u8], width: usize, height: usize, lsb_first: bool, rot180: bool) -> Vec<Vec<u8>> {
    let bytes = width.div_ceil(8);
    (0..height)
        .map(|oy| {
            let sy = if rot180 { height - 1 - oy } else { oy };
            let mut row = vec![0u8; bytes];
            for ox in 0..width {
                let sx = if rot180 { width - 1 - ox } else { ox };
                if mono[sy * width + sx] != 0 {
                    row[ox >> 3] |= if lsb_first { 1 << (ox & 7) } else { 0x80 >> (ox & 7) };
                }
            }
            row
        })
        .collect()
}

/// `GS v 0` blocks of at most `band` rows.
fn raster_blocks(rows: &[Vec<u8>], band: usize) -> Vec<u8> {
    let w = rows.first().map_or(0, Vec::len);
    let mut out = Vec::new();
    for part in rows.chunks(band) {
        let n = part.len();
        out.extend([
            0x1d,
            0x76,
            0x30,
            0x00,
            (w & 0xff) as u8,
            ((w >> 8) & 0xff) as u8,
            (n & 0xff) as u8,
            ((n >> 8) & 0xff) as u8,
        ]);
        for r in part {
            out.extend_from_slice(r);
        }
    }
    out
}

/// `pct(darkness)`: 1–100 as a fraction.
fn pct(darkness: f64) -> f64 {
    js_max(1.0, js_min(100.0, darkness)) / 100.0
}

/// `buildJob`: the print, as steps, for an RGBA picture already at the printer's width.
pub fn build_job(
    protocol: &str,
    rgba: &[u8],
    width: usize,
    height: usize,
    o: &JobOptions<'_>,
) -> Result<Vec<PrintStep>, String> {
    let mono = monochrome(rgba, width, height, o.mode, o.threshold);
    let feed = js_max(0.0, js_round(o.feed_lines));
    let d = pct(o.darkness);
    // The picture turned over: YHK's firmware wants it so; Flip turns it (back) for any printer.
    let rot180 = (protocol == "yhk") != o.flip;
    Ok(match protocol {
        "mxw" => mxw_job(pack_rows(&mono, width, height, true, rot180), feed * 24.0),
        "cat" => {
            let rows = pack_rows(&mono, width, height, true, rot180);
            let energy = js_max(256.0, js_round(d * 65535.0));
            let dots = js_min(65535.0, feed * 24.0);
            let mut bytes = [
                cat_packet(0xa3, &[0x00]), // get state
                cat_packet(0xa4, &[0x33]), // quality
                cat_packet(0xa6, &CAT_LATTICE_START),
                cat_packet(0xbd, &[0x23]), // speed
                cat_packet(0xaf, &le16(energy)),
                cat_packet(0xbe, &[0x00]), // image mode
            ]
            .concat();
            for r in &rows {
                bytes.extend(cat_packet(0xa2, r));
            }
            if dots > 0.0 {
                bytes.extend(cat_packet(0xa1, &le16(dots)));
            }
            bytes.extend(cat_packet(0xa6, &CAT_LATTICE_END));
            vec![PrintStep::write(bytes)]
        }
        "yhk" => {
            let rows = pack_rows(&mono, width, height, false, rot180);
            let mut bytes = vec![0x1b, 0x40, 0x1b, 0x20, byte(js_round(d * 255.0)), 0x1d, 0x49, 0xf0, 0x19];
            bytes.extend(raster_blocks(&rows, 0xffff));
            // Bare line feeds end it.
            bytes.extend(zeroes(js_max(4.0, feed), 0x0a)?);
            vec![PrintStep::write(bytes)]
        }
        "luck" => {
            let rows = pack_rows(&mono, width, height, false, rot180);
            let level = if d < 0.34 {
                0
            } else if d < 0.67 {
                1
            } else {
                2
            };
            vec![
                PrintStep::then_wait(vec![0x10, 0xff, 0x10, 0x00, level], 300.0), // density
                PrintStep::then_wait(vec![0x10, 0xff, 0xf1, 0x03], 300.0),        // enable
                PrintStep::then_wait(vec![0; 12], 300.0),                         // wake
                PrintStep::then_wait(raster_blocks(&rows, 0xffff), 500.0),
                PrintStep::then_wait(vec![0x1b, 0x4a, byte(js_min(255.0, js_max(1.0, feed * 24.0)))], 300.0), // ESC J n
                PrintStep::then_wait(vec![0x10, 0xff, 0xf1, 0x45], 1500.0),                                   // stop
            ]
        }
        // phomemo, escpos and anything else.
        _ => {
            let rows = pack_rows(&mono, width, height, false, rot180);
            let mut bytes = vec![0x1b, 0x40];
            if protocol == "phomemo" {
                bytes.extend([0x1f, 0x11, 0x02, 0x04]);
            } else if o.density {
                bytes.extend([0x12, byte(js_round(d * 255.0))]); // DC2 n
            }
            // Phomemo's drivers keep to 255 rows a block; other ESC/POS printers take one block.
            bytes.extend(raster_blocks(&rows, if protocol == "phomemo" { 255 } else { 0xffff }));
            bytes.extend([0x1b, 0x64, byte(js_min(255.0, feed))]);
            vec![PrintStep::write(bytes)]
        }
    })
}

/// An MXW01 print: ask with the row count (0xA9: rows, 0x30, mode 0 = 1 bit), send the rows to the
/// data characteristic, end with 0xAD. It has no feed command, so `blank` white rows follow.
fn mxw_job(rows: Vec<Vec<u8>>, blank: f64) -> Vec<PrintStep> {
    let w = rows.first().map_or(48, Vec::len);
    let mut all = rows;
    // Rows past the 65535 the request counts are never sent, so none are made: there, an endless
    // feed runs out of memory.
    let mut i = 0.0;
    while i < blank && all.len() < 0xffff {
        all.push(vec![0; w]);
        i += 1.0;
    }
    let n = all.len().min(0xffff);
    vec![
        PrintStep::then_wait(mxw_packet(0xa9, &[(n & 0xff) as u8, ((n >> 8) & 0xff) as u8, 0x30, 0x00]), 300.0),
        PrintStep { bytes: all[..n].concat(), wait_ms: None, data: true },
        PrintStep::then_wait(mxw_packet(0xad, &[0x00]), 500.0),
    ]
}

/// `feedJob`: feed paper by `lines` text lines, in the printer's own language.
pub fn feed_job(protocol: &str, lines: f64, width: usize) -> Result<Vec<PrintStep>, String> {
    let n = js_max(0.0, js_min(40.0, js_round(lines)));
    Ok(match protocol {
        "cat" => vec![PrintStep::write([cat_packet(0xbd, &[0x19]), cat_packet(0xa1, &le16(n * 24.0))].concat())],
        "mxw" => mxw_job(vec![vec![0; width.div_ceil(8)]], js_max(0.0, n * 24.0 - 1.0)),
        "yhk" => vec![PrintStep::write(zeroes(js_max(1.0, n), 0x0a)?)],
        "luck" => vec![PrintStep::write(vec![0x1b, 0x4a, byte(js_min(255.0, js_max(1.0, n * 24.0)))])],
        _ => vec![PrintStep::write(vec![0x1b, 0x64, byte(n)])],
    })
}

/// `catFlowControl`: a cat printer's "pause" (`true`) or "resume" (`false`), command 0xAE, in a
/// notification; `None` when it says neither.
pub fn cat_flow_control(v: &[u8]) -> Option<bool> {
    let mut paused = None;
    let mut i = 0;
    while i + 5 < v.len() {
        if v[i] == 0x51 && v[i + 1] == 0x78 {
            let len = usize::from(v[i + 4]) | (usize::from(v[i + 5]) << 8);
            if v[i + 2] == 0xae {
                paused = Some(v.get(i + 6).copied().unwrap_or(0) & 0x10 != 0);
            }
            i += 8 + len;
        } else {
            i += 1;
        }
    }
    paused
}

/// Whether `name` starts with `prefix`, as a case-insensitive regular expression without the `u`
/// flag matches: ASCII letters only.
fn starts_ci(name: &str, prefix: &str) -> bool {
    name.len() >= prefix.len() && name.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// `protocolFromName`: the protocol a printer's name gives away (YHK D346 → yhk, GB01 → cat,
/// MXW01 → mxw).
pub fn protocol_from_name(name: &str) -> Option<&'static str> {
    let n = latch_value::number::js_trim(name);
    if starts_ci(n, "YHK") {
        return Some("yhk");
    }
    if starts_ci(n, "MXW") {
        return Some("mxw");
    }
    // Cat-family names speak `51 78` whatever service they come in on.
    ["GB0", "GB2", "GT0", "GT2", "MX0", "MX1", "YT0", "Cat", "YUE"].iter().any(|p| starts_ci(n, p)).then_some("cat")
}
