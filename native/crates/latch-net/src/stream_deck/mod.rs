//! What a Stream Deck is sent and what its reports mean: the part of @elgato-stream-deck/core
//! 7.9.0 that services/hardware/streamDeck.ts uses through @elgato-stream-deck/webhid
//! (`fillKeyColor`, `fillPanelBuffer`, `clearPanel`, the `down` and `up` events), ported line for
//! line for a native host's USB HID ([`crate::live`] with the `hid` feature). It writes nothing
//! itself: each call gives the reports to send, in the order the library queues them.
//!
//! Checked against the library by `replay_stream_deck` (latch-nodes/tests/adapters.rs), which
//! replays `_adapters/stream-deck.json` (recorded by tests/unit/vectors/adapters.test.ts from
//! src/renderer/services/hardware/streamDeck.vectors.ts): every model, packet by packet. JPEG is
//! a stand-in there, as Chrome's canvas encoder can't be matched; a host gives its own encoder.
//!
//! One difference, on purpose: the webhid wrapper pads a feature report to the length the device
//! describes, and its copy stops a byte short, so a key's colour reaches a device whose report is
//! longer without its blue. [`pad_feature`] copies all of it (the recording keeps what the
//! wrapper sends, and the replay checks that only that byte differs).
//!
//! Not ported, as no node uses them: key images (`fillKeyBuffer`), brightness, firmware and serial
//! queries, touch-strip images and encoder colours other than the blank, encoder turns and
//! presses, touch-strip taps, the NFC reader.
//!
//! @elgato-stream-deck/core is Copyright (c) 2021 Julian Waller, under this licence:
//!
//! Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//! and associated documentation files (the "Software"), to deal in the Software without
//! restriction, including without limitation the rights to use, copy, modify, merge, publish,
//! distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//! Software is furnished to do so, subject to the following conditions:
//!
//! The above copyright notice and this permission notice shall be included in all copies or
//! substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
//! BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
//! NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//! DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//! OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

pub mod models;

use std::collections::HashMap;

use models::{Button, Drive, Feedback, Model, Strip, Transform};

/// A report for the device: a feature report or an output report, its report id first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Write {
    Feature(Vec<u8>),
    Report(Vec<u8>),
}

/// A JPEG encoder: RGBA pixels, width, height (`encodeJPEG`).
pub type Jpeg<'a> = &'a mut dyn FnMut(&[u8], u32, u32) -> Vec<u8>;

const INVALID_KEY: &str = "Expected a valid keyIndex";
const INVALID_RGB: &str = "Expected a valid color RGB value 0 - 255";
const BMP_HEADER_LENGTH: usize = 54;

/// One open deck: its model, and which keys it last reported down.
#[derive(Debug, Clone)]
pub struct Driver {
    pub model: Model,
    down: Vec<bool>,
}

/// The rows and columns the screens take up, and a screen's size.
struct Span {
    min_row: u32,
    min_col: u32,
    rows: u32,
    columns: u32,
    size: (u32, u32),
}

/// Where a key's pixels sit in a buffer (`sourceOptions`).
#[derive(Clone, Copy)]
struct Source {
    rgba: bool,
    offset: usize,
    stride: usize,
}

/// The pixel layout a model takes (`colorMode`): BGR for gen1's bitmaps, RGBA for JPEG.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Bgr,
    Rgba,
}

/// The header a packet starts with (headerGenerator.js), and what it names.
#[derive(Clone, Copy)]
enum Header {
    Gen1 { key: u32 },
    Gen2 { key: u32 },
    Strip { width: u32, height: u32 },
    Neo,
}

impl Header {
    fn len(self) -> usize {
        match self {
            Header::Gen1 { .. } | Header::Strip { .. } => 16,
            Header::Gen2 { .. } | Header::Neo => 8,
        }
    }

    fn write(self, p: &mut [u8], part: usize, last: bool, body: usize) {
        p[0] = 0x02;
        let le = |p: &mut [u8], at: usize, v: usize| p[at..at + 2].copy_from_slice(&(v as u16).to_le_bytes());
        match self {
            Header::Gen1 { key } => {
                p[1] = 0x01;
                p[2] = part as u8;
                p[4] = u8::from(last);
                p[5] = (key + 1) as u8;
            }
            Header::Gen2 { key } => {
                p[1] = 0x07;
                p[2] = key as u8;
                p[3] = u8::from(last);
                le(p, 4, body);
                le(p, 6, part);
            }
            Header::Strip { width, height } => {
                // Written at x 0, y 0: the whole strip, as a blank writes it.
                p[1] = 0x0c;
                le(p, 2, 0);
                le(p, 4, 0);
                le(p, 6, width as usize);
                le(p, 8, height as usize);
                p[10] = u8::from(last);
                le(p, 11, part);
                le(p, 13, body);
            }
            Header::Neo => {
                p[1] = 0x0b;
                p[2] = 0;
                p[3] = u8::from(last);
                le(p, 4, body);
                le(p, 6, part);
            }
        }
    }
}

/// `new Uint8Array([v])` / `setUint8(v)`: whole part, modulo 256; NaN and infinities are 0.
fn to_u8(v: f64) -> u8 {
    if v.is_finite() { v.trunc().rem_euclid(256.0) as u8 } else { 0 }
}

/// `transformImageBuffer`: a key's pixels from `source`, flipped and turned as the model takes
/// them, in its layout, after `pad` bytes (a bitmap's header).
#[allow(clippy::too_many_arguments)]
fn transform(source: &[u8], from: Source, to: Transform, mode: Mode, pad: usize, width: u32, height: u32) -> Vec<u8> {
    let (tw, th) = if to.rotate { (height as usize, width as usize) } else { (width as usize, height as usize) };
    let bpp = if mode == Mode::Rgba { 4 } else { 3 };
    let src_bpp = if from.rgba { 4 } else { 3 };
    let mut out = vec![0u8; pad + tw * th * bpp];
    // The source is RGB(A); the bitmaps BGR.
    let swap = mode == Mode::Bgr;
    for y in 0..th {
        let row = pad + tw * bpp * y;
        for x in 0..tw {
            let mut x2 = if to.x_flip { tw - x - 1 } else { x };
            let mut y2 = if to.y_flip { th - y - 1 } else { y };
            if to.rotate {
                std::mem::swap(&mut x2, &mut y2);
            }
            let at = y2 * from.stride + from.offset + x2 * src_bpp;
            let (r, g, b) = (source[at], source[at + 1], source[at + 2]);
            let t = row + x * bpp;
            if swap {
                out[t..t + 3].copy_from_slice(&[b, g, r]);
            } else {
                out[t..t + 3].copy_from_slice(&[r, g, b]);
            }
            if bpp == 4 {
                out[t + 3] = 255;
            }
        }
    }
    out
}

/// `writeBMPHeader`: a 24-bit BITMAPINFOHEADER bitmap.
fn bmp_header(buf: &mut [u8], width: u32, height: u32, image_bytes: usize, ppm: u32) {
    let image_bytes = image_bytes as u32;
    buf[0] = b'B';
    buf[1] = b'M';
    let mut put = |at: usize, v: u32| buf[at..at + 4].copy_from_slice(&v.to_le_bytes());
    put(2, image_bytes + 54);
    put(6, 0);
    put(10, 54);
    put(14, 40);
    put(18, width);
    put(22, height);
    put(26, 1 | (24 << 16));
    put(30, 0);
    put(34, image_bytes);
    put(38, ppm);
    put(42, ppm);
    put(46, 0);
    put(50, 0);
}

/// `StreamdeckDefaultImageWriter`: the image in 1024-byte packets, each with its header.
fn packets(header: Header, bytes: &[u8]) -> Vec<Write> {
    const MAX_PACKET_SIZE: usize = 1024;
    let payload = MAX_PACKET_SIZE - header.len();
    let mut out = Vec::new();
    let mut remaining = bytes.len();
    let mut part = 0;
    while remaining > 0 {
        let mut packet = vec![0u8; MAX_PACKET_SIZE];
        let count = remaining.min(payload);
        header.write(&mut packet, part, remaining <= payload, count);
        let at = bytes.len() - remaining;
        remaining -= count;
        packet[header.len()..header.len() + count].copy_from_slice(&bytes[at..at + count]);
        out.push(Write::Report(packet));
        part += 1;
    }
    out
}

/// `StreamdeckOriginalImageWriter`: the original's two big packets, half the image in each.
fn original_packets(key: u32, bytes: &[u8]) -> Vec<Write> {
    const MAX_PACKET_SIZE: usize = 8191;
    let header = Header::Gen1 { key };
    let half = bytes.len() / 2;
    let mut first = vec![0u8; MAX_PACKET_SIZE];
    header.write(&mut first, 0x01, false, half);
    first[16..16 + half].copy_from_slice(&bytes[..half]);
    let mut second = vec![0u8; MAX_PACKET_SIZE];
    header.write(&mut second, 0x02, true, half);
    second[16..16 + bytes.len() - half].copy_from_slice(&bytes[half..]);
    vec![Write::Report(first), Write::Report(second)]
}

fn key_rgb(key: u32, rgb: [u8; 3]) -> Write {
    Write::Feature(vec![0x03, 0x06, key as u8, rgb[0], rgb[1], rgb[2]])
}

impl Driver {
    pub fn new(model: Model) -> Driver {
        let keys = model.buttons.iter().map(|b| b.index as usize + 1).max().unwrap_or(0);
        Driver { model, down: vec![false; keys] }
    }

    /// The device of this product id, if it's a Stream Deck the library knows.
    pub fn for_product(product_id: u16) -> Option<Driver> {
        models::by_product_id(product_id).map(Driver::new)
    }

    /// Its buttons as the handle lists them: index, and whether it shows anything.
    pub fn buttons(&self) -> Vec<(u32, bool)> {
        self.model.buttons.iter().map(|b| (b.index, b.feedback != Feedback::None)).collect()
    }

    fn screens(&self) -> impl Iterator<Item = &Button> {
        self.model.buttons.iter().filter(|b| b.feedback == Feedback::Lcd)
    }

    /// The grid the screens span (`calculateLcdGridSpan`), with the first one's size.
    fn span(&self) -> Option<Span> {
        let first = self.screens().next()?;
        let (rows, columns) = (|| self.screens().map(|b| b.row), || self.screens().map(|b| b.column));
        let (min_row, max_row) = (rows().min()?, rows().max()?);
        let (min_col, max_col) = (columns().min()?, columns().max()?);
        Some(Span { min_row, min_col, rows: max_row - min_row + 1, columns: max_col - min_col + 1, size: first.size })
    }

    /// `calculateFillPanelDimensions()`: every screen together; none on a Pedal.
    pub fn panel(&self) -> Option<(u32, u32)> {
        if self.model.drive == Drive::Pedal {
            return None;
        }
        self.span().map(|s| (s.columns * s.size.0, s.rows * s.size.1))
    }

    /// A key's image, from `pixels` where `from` says it is.
    fn image(&self, button: &Button, pixels: &[u8], from: Source, jpeg: Jpeg) -> Vec<Write> {
        let (w, h) = button.size;
        match self.model.drive {
            Drive::Original | Drive::SixKey => {
                let (to, ppm) = if self.model.drive == Drive::Original {
                    (Transform { x_flip: true, ..Transform::default() }, 3780)
                } else {
                    (Transform { rotate: true, y_flip: true, x_flip: false }, 2835)
                };
                let mut bytes = transform(pixels, from, to, Mode::Bgr, BMP_HEADER_LENGTH, w, h);
                let image = bytes.len() - BMP_HEADER_LENGTH;
                bmp_header(&mut bytes, w, h, image, ppm);
                if self.model.drive == Drive::Original {
                    original_packets(button.hid_index, &bytes)
                } else {
                    packets(Header::Gen1 { key: button.hid_index }, &bytes)
                }
            }
            Drive::Gen2(to) => {
                let bytes = transform(pixels, from, to, Mode::Rgba, 0, w, h);
                packets(Header::Gen2 { key: button.hid_index }, &jpeg(&bytes, w, h))
            }
            Drive::Pedal => Vec::new(),
        }
    }

    fn button(&self, key: u32) -> Option<&Button> {
        self.model.buttons.iter().find(|b| b.index == key)
    }

    /// `fillKeyColor(key, r, g, b)`.
    pub fn fill_key_color(&self, key: u32, rgb: [f64; 3], jpeg: Jpeg) -> Result<Vec<Write>, String> {
        let button = self.button(key).ok_or(INVALID_KEY)?;
        // The Pedal's service takes any colour and shows none.
        if self.model.drive == Drive::Pedal {
            return Ok(Vec::new());
        }
        if rgb.iter().any(|&v| !(0.0..=255.0).contains(&v) && !v.is_nan()) {
            return Err(INVALID_RGB.into());
        }
        if button.feedback == Feedback::None {
            return Err(INVALID_KEY.into());
        }
        let rgb = rgb.map(to_u8);
        if self.model.supports_rgb_key_fill || button.feedback == Feedback::Rgb {
            return Ok(vec![key_rgb(button.hid_index, rgb)]);
        }
        let (w, h) = button.size;
        let pixels: Vec<u8> = [rgb[0], rgb[1], rgb[2], 255].repeat((w * h) as usize);
        Ok(self.image(button, &pixels, Source { rgba: true, offset: 0, stride: w as usize * 4 }, jpeg))
    }

    /// `fillPanelBuffer(rgba, { format: 'rgba' })`: the image across every screen, top row first.
    pub fn fill_panel(&self, rgba: &[u8], jpeg: Jpeg) -> Result<Vec<Write>, String> {
        if self.model.drive == Drive::Pedal {
            return Ok(Vec::new());
        }
        let span = self.span().ok_or("Panel does not support being filled")?;
        let (width, height) = (span.columns * span.size.0, span.rows * span.size.1);
        let expected = 4 * width as usize * height as usize;
        if rgba.len() != expected {
            return Err(format!("Expected image buffer of length {expected}, got length {}", rgba.len()));
        }
        let stride = width as usize * 4;
        let mut out = Vec::new();
        for button in self.screens() {
            let row = (button.row - span.min_row) as usize;
            let column = (button.column - span.min_col) as usize;
            let offset = stride * row * button.size.1 as usize + column * button.size.0 as usize * 4;
            out.extend(self.image(button, rgba, Source { rgba: true, offset, stride }, jpeg));
        }
        Ok(out)
    }

    /// `clearPanel()`: the keys, then the encoders' lights, then the touch strip.
    pub fn clear_panel(&self, jpeg: Jpeg) -> Vec<Write> {
        if self.model.drive == Drive::Pedal {
            return Vec::new();
        }
        let mut out = Vec::new();
        if self.model.fullscreen_panels > 0 {
            for screen in 0..self.model.fullscreen_panels {
                out.push(Write::Feature(vec![0x03, 0x05, screen, 0, 0, 0]));
            }
        } else {
            for button in &self.model.buttons {
                match button.feedback {
                    Feedback::Rgb => out.push(key_rgb(button.hid_index, [0; 3])),
                    Feedback::Lcd if self.model.supports_rgb_key_fill => out.push(key_rgb(button.hid_index, [0; 3])),
                    Feedback::Lcd => {
                        let (w, h) = button.size;
                        let black = vec![0u8; (w * h * 3) as usize];
                        out.extend(self.image(
                            button,
                            &black,
                            Source { rgba: false, offset: 0, stride: w as usize * 3 },
                            jpeg,
                        ));
                    }
                    Feedback::None => {}
                }
            }
        }
        for encoder in &self.model.encoders {
            let mut light = |command: u8| {
                let mut packet = vec![0u8; 1024];
                packet[..3].copy_from_slice(&[0x02, command, encoder.index as u8]);
                out.push(Write::Report(packet));
            };
            if encoder.has_led {
                light(0x10);
            }
            if encoder.ring_steps > 0 {
                light(0x0f);
            }
        }
        if let Some((strip, (w, h))) = self.model.strip {
            let black = vec![0u8; (w * h * 4) as usize];
            let from = Source { rgba: true, offset: 0, stride: w as usize * 4 };
            out.extend(match strip {
                Strip::Generic { rotate } => {
                    let to = Transform { rotate, y_flip: rotate, x_flip: false };
                    let bytes = transform(&black, from, to, Mode::Rgba, 0, w, h);
                    let (jw, jh) = if rotate { (h, w) } else { (w, h) };
                    packets(Header::Strip { width: w, height: h }, &jpeg(&bytes, jw, jh))
                }
                Strip::Neo => {
                    let to = Transform { x_flip: true, y_flip: true, rotate: false };
                    let bytes = transform(&black, from, to, Mode::Rgba, 0, w, h);
                    packets(Header::Neo, &jpeg(&bytes, w, h))
                }
            });
        }
        out
    }

    /// An input report (its id, then its data): the keys that went down or up, in the order the
    /// library tells of them. Encoders, the touch strip and the NFC reader aren't keys.
    pub fn input(&mut self, report_id: u8, data: &[u8]) -> Vec<(u32, bool)> {
        if report_id != 0x01 {
            return Vec::new();
        }
        let gen2 = matches!(self.model.drive, Drive::Gen2(_));
        if gen2 && data.first() != Some(&0x00) {
            return Vec::new();
        }
        let offset = self.model.key_data_offset;
        let mut out = Vec::new();
        for button in &self.model.buttons {
            let pressed = data.get(offset + button.hid_index as usize).is_some_and(|&b| b != 0);
            let was = &mut self.down[button.index as usize];
            if pressed != *was {
                *was = pressed;
                out.push((button.index, pressed));
            }
        }
        out
    }
}

/// A feature report at the length the device describes it (not counting its id), as the webhid
/// wrapper sends it: cut or filled with zeros. Unlike the wrapper's, every byte that fits is kept.
pub fn pad_feature(mut report: Vec<u8>, lengths: &HashMap<u8, usize>) -> Vec<u8> {
    if let Some(&len) = report.first().and_then(|id| lengths.get(id))
        && report.len() - 1 != len
    {
        report.resize(len + 1, 0);
    }
    report
}

/// Each feature report's length in bytes (its id apart), from the device's HID report descriptor:
/// what Chrome's `collections` give the webhid wrapper. Reports without an id are left out, as the
/// wrapper leaves them.
pub fn feature_lengths(descriptor: &[u8]) -> HashMap<u8, usize> {
    let mut bits: HashMap<u8, usize> = HashMap::new();
    // The global items that matter: report size, count and id, and the stack Push and Pop keep.
    let (mut size, mut count, mut id) = (0usize, 0usize, 0u8);
    let mut stack = Vec::new();
    let mut i = 0;
    while i < descriptor.len() {
        let prefix = descriptor[i];
        if prefix == 0xfe {
            // A long item: its data size, its tag, its data.
            i += 3 + descriptor.get(i + 1).copied().unwrap_or(0) as usize;
            continue;
        }
        let n = [0, 1, 2, 4][(prefix & 3) as usize];
        let data = descriptor.get(i + 1..i + 1 + n).unwrap_or(&[]);
        let value = data.iter().rev().fold(0usize, |v, &b| (v << 8) | b as usize);
        match prefix & 0xfc {
            0x74 => size = value,
            0x94 => count = value,
            0x84 => id = value as u8,
            0xa4 => stack.push((size, count, id)),
            0xb4 => (size, count, id) = stack.pop().unwrap_or((size, count, id)),
            0xb0 if id != 0 => *bits.entry(id).or_default() += size * count,
            _ => {}
        }
        i += 1 + n;
    }
    bits.into_iter().map(|(id, b)| (id, b.div_ceil(8))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An image filling its last packet exactly still marks that packet last.
    #[test]
    fn a_full_last_packet_is_marked_last() {
        let sent = packets(Header::Gen2 { key: 4 }, &[7u8; 2 * 1016]);
        let heads: Vec<[u8; 8]> = sent
            .iter()
            .map(|w| match w {
                Write::Report(p) => p[..8].try_into().unwrap(),
                Write::Feature(_) => panic!("a report"),
            })
            .collect();
        assert_eq!(heads, [[2, 7, 4, 0, 0xf8, 3, 0, 0], [2, 7, 4, 1, 0xf8, 3, 1, 0]]);
    }

    /// NaN passes the library's range check (`NaN < 0` is false) and becomes 0 in the report.
    #[test]
    fn a_nan_colour_is_sent_as_zero() {
        let deck = Driver::for_product(0x0080).unwrap();
        let sent = deck.fill_key_color(1, [f64::NAN, 5.0, 6.0], &mut |_, _, _| Vec::new());
        assert_eq!(sent, Ok(vec![Write::Feature(vec![3, 6, 1, 0, 5, 6])]));
        let original = Driver::for_product(0x0060).unwrap();
        assert!(original.fill_key_color(1, [f64::NAN, 5.0, 6.0], &mut |_, _, _| Vec::new()).is_ok());
    }

    #[test]
    fn reads_feature_lengths_from_a_descriptor() {
        // Vendor page, report 3: 31 bytes; a Push/Pop round leaves report 3's size as it was;
        // report 5: 2 × 4 bits.
        let descriptor = [
            0x06, 0x00, 0xff, 0x09, 0x01, 0xa1, 0x01, 0x85, 0x03, 0x75, 0x08, 0x95, 0x1f, 0xb1, 0x02, 0xa4, 0x75, 0x01,
            0x95, 0x03, 0x81, 0x02, 0xb4, 0x85, 0x05, 0x75, 0x04, 0x95, 0x02, 0xb1, 0x02, 0xc0,
        ];
        let lengths = feature_lengths(&descriptor);
        assert_eq!(lengths.get(&3), Some(&31));
        assert_eq!(lengths.get(&5), Some(&1));
        assert_eq!(lengths.len(), 2);
    }

    #[test]
    fn pads_and_cuts_a_feature_report() {
        let lengths = HashMap::from([(3u8, 7usize), (4, 2)]);
        assert_eq!(pad_feature(vec![3, 6, 1, 10, 20, 30], &lengths), vec![3, 6, 1, 10, 20, 30, 0, 0]);
        assert_eq!(pad_feature(vec![4, 1, 2, 3], &lengths), vec![4, 1, 2]);
        assert_eq!(pad_feature(vec![9, 1], &lengths), vec![9, 1]);
    }

    #[test]
    fn colours_become_bytes_as_a_uint8array_makes_them() {
        assert_eq!([127.6, 0.4, 255.0, f64::NAN].map(to_u8), [127, 0, 255, 0]);
    }
}
