//! The raster against Chrome: every picture in `native/defs/canvas-pixels/` (recorded by
//! `tests/chrome/canvasPixels.ts` in the app), drawn here from the same ops and compared pixel by
//! pixel.

use flate2::read::ZlibDecoder;
use latch_canvas::{Image, Images, Surface};
use latch_core::canvas::Op;
use latch_value::Value;
use serde_json::Value as J;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

fn dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../defs/canvas-pixels")
}

/// A PNG as `canvasPixels.ts` writes one: 8-bit RGBA, one IDAT, rows filtered with Sub.
fn png(name: &str) -> Image {
    let d = std::fs::read(dir().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
    let be = |at: usize| u32::from_be_bytes(d[at..at + 4].try_into().unwrap());
    let (width, height) = (be(16), be(20));
    let mut at = 8;
    let mut zipped = Vec::new();
    while at < d.len() {
        let len = be(at) as usize;
        if &d[at + 4..at + 8] == b"IDAT" {
            zipped.extend_from_slice(&d[at + 8..at + 8 + len]);
        }
        at += 12 + len;
    }
    let mut raw = Vec::new();
    ZlibDecoder::new(&zipped[..]).read_to_end(&mut raw).unwrap();
    let row = width as usize * 4;
    let mut rgba = Vec::with_capacity(row * height as usize);
    for line in raw.chunks_exact(row + 1) {
        assert_eq!(line[0], 1, "{name}: rows are filtered with Sub");
        let start = rgba.len();
        for (i, b) in line[1..].iter().enumerate() {
            let left = if i >= 4 { rgba[start + i - 4] } else { 0 };
            rgba.push(b.wrapping_add(left));
        }
    }
    Image { width, height, rgba }
}

/// Writes `rgba` as a PNG (for `LATCH_CANVAS_DUMP`: a picture to look at beside Chrome's).
fn write_png(path: &Path, w: u32, h: u32, rgba: &[u8]) {
    use flate2::{Compression, Crc, write::ZlibEncoder};
    use std::io::Write;
    let mut raw = Vec::new();
    for row in rgba.chunks_exact(w as usize * 4) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
    z.write_all(&raw).unwrap();
    let chunk = |out: &mut Vec<u8>, kind: &[u8], data: &[u8]| {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut crc = Crc::new();
        crc.update(kind);
        crc.update(data);
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&crc.sum().to_be_bytes());
    };
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = [w.to_be_bytes(), h.to_be_bytes()].concat();
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &z.finish().unwrap());
    chunk(&mut out, b"IEND", &[]);
    std::fs::write(path, out).unwrap();
}

/// The JSON of a case's op as a value (numbers, strings, arrays: all an op holds).
fn value(j: &J) -> Value {
    match j {
        J::Number(n) => Value::Num(n.as_f64().unwrap()),
        J::String(s) => s.as_str().into(),
        J::Array(a) => Value::array(a.iter().map(value).collect()),
        J::Bool(b) => Value::Bool(*b),
        _ => Value::Null,
    }
}

/// A case's source images, by the id its `drawImage`s name.
struct Sources(HashMap<String, Image>);

impl Images for Sources {
    fn image(&mut self, source: &Value) -> Option<Image> {
        let Value::Str(id) = source else { return None };
        self.0.get::<str>(id).map(|i| Image { width: i.width, height: i.height, rgba: i.rgba.clone() })
    }
}

/// How a picture differs from Chrome's: the largest difference in any channel, and how many pixels
/// differ by more than 2, 16 and 64 in some channel. Colours are compared premultiplied, as a
/// canvas keeps them: unpremultiplied, a pixel of alpha 3 can only be 0, 85, 170 or 255 a channel.
#[derive(Debug, Default)]
struct Diff {
    max: u8,
    over2: usize,
    over16: usize,
    over64: usize,
}

fn premultiplied(p: &[u8]) -> [u8; 4] {
    let m = |c: u8| ((u32::from(c) * u32::from(p[3]) + 127) / 255) as u8;
    [m(p[0]), m(p[1]), m(p[2]), p[3]]
}

fn diff(a: &[u8], b: &[u8]) -> Diff {
    let mut d = Diff::default();
    for (p, q) in a.chunks_exact(4).zip(b.chunks_exact(4)) {
        let (p, q) = (premultiplied(p), premultiplied(q));
        let m = (0..4).map(|i| p[i].abs_diff(q[i])).max().unwrap();
        d.max = d.max.max(m);
        d.over2 += usize::from(m > 2);
        d.over16 += usize::from(m > 16);
        d.over64 += usize::from(m > 64);
    }
    d
}

/// How far a picture may be from Chrome's, when it's more than 2 a channel anywhere: the largest
/// difference, and how many pixels may be out by more than 16 (`None`: within 2 everywhere).
/// Measured on Chrome 150 (macOS); a margin of 4 and a tenth.
///
/// Edges. Chrome anti-aliases rects and circles analytically and other paths with 4× MSAA (whole
/// quarters of a pixel); here a pixel is covered by the exact area inside (`coverage.rs`), which
/// both come to on average: each picture's total coverage agrees to within 1% of an edge pixel,
/// while one MSAA pixel can be half out. At a rect's corner Chrome covers as much as the lesser of
/// the two edges does, here their product.
fn bound(case: &str) -> Option<(u8, usize)> {
    Some(match case {
        // Rects' corners, dots' rims: analytic in Chrome.
        "fill-rects" => (36, 8),
        "dots" => (75, 7),
        "shadow-dots" => (17, 2),
        // The destination disc's rim, analytic, under each operator.
        "composite-color-dodge" => (121, 14), // a trace of the rim's red takes dodge from 0 to all
        c if c.starts_with("composite-") && c != "composite-copy" => (28, 4),
        // Paths: MSAA in Chrome.
        "stroke-rects" => (68, 26),
        "polyline" => (72, 1235),
        "miter-joins" => (44, 1124),
        "close-path" => (64, 923),
        "fill-nonzero" => (58, 412),
        "rect-path" => (72, 358),
        "arcs" => (135, 1484),
        "global-alpha" => (25, 21),
        "shadow-stroke" => (62, 447),
        "overlay-frame" => (46, 308),
        // A drawImage at no whole pixel, which no node draws: Chrome (Graphite) anti-aliases the
        // top and right edges and snaps the left and bottom ones.
        "image-fractional" => (132, 490),
        // Glyph edges. Chrome on macOS has Core Text draw each glyph, whose font smoothing grows
        // it by about 0.3 px a side, and Skia's mask gamma, which depends on the text's colour
        // (white's edges cover nearly half again what black's do at 6 px); Chrome on Linux does
        // neither. Here a glyph's outline is covered exactly, as any path's. Where text goes is
        // exact (`tests/text.rs`): a pixel's shift puts each past its bound.
        "text-lists" => (203, 5422),
        "text-align-baseline" => (172, 2952),
        "text-shadow" => (186, 2894),
        "text-fallback" => (178, 4079),
        // The Thermal Printer's text, black on white: Chrome's glyphs carry 13% (24 px) and 15%
        // (10 px) more ink than these, so a print's text is that much lighter natively. Growing
        // each outline evenly (0.15 to 0.35 px a side) doesn't bring the pictures closer.
        "text-printer" => (184, 3975),
        "text-printer-small" => (128, 897),
        _ => return None,
    })
}

#[test]
fn pictures_match_chrome() {
    let table: J = serde_json::from_str(&std::fs::read_to_string(dir().join("cases.json")).unwrap()).unwrap();
    let (mut out, mut wrong) = (Vec::new(), Vec::new());
    // Text is drawn in the machine's fonts: its pictures were taken on macOS, and are checked there.
    let text_here = cfg!(target_os = "macos");
    let mut fonts = if text_here { latch_canvas::Fonts::system() } else { latch_canvas::Fonts::none() };
    for case in table["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if name.starts_with("text-") && !text_here {
            println!("{name}: skipped, its text is in macOS's fonts");
            continue;
        }
        let mut sources = Sources(HashMap::new());
        if let Some(images) = case["images"].as_object() {
            for id in images.keys() {
                sources.0.insert(id.clone(), png(&format!("{name}.{id}.png")));
            }
        }
        let (w, h) = (case["width"].as_u64().unwrap() as u32, case["height"].as_u64().unwrap() as u32);
        let mut s = Surface::new(w, h);
        for op in case["ops"].as_array().unwrap() {
            let op = Op::from_value(&value(op)).unwrap_or_else(|| panic!("{name}: {op}"));
            s.apply(&op, &mut sources, &mut fonts);
        }
        let chrome = png(&format!("{name}.png"));
        assert_eq!(s.size(), (chrome.width, chrome.height), "{name}");
        let d = diff(&s.rgba(), &chrome.rgba);
        // LATCH_CANVAS_DUMP=<dir>: each picture as drawn here, beside Chrome's, to look at.
        if let Ok(to) = std::env::var("LATCH_CANVAS_DUMP") {
            write_png(&Path::new(&to).join(format!("{name}.native.png")), w, h, &s.rgba());
        }
        out.push(format!("{name:28} max {:3}  >2 {:6}  >16 {:6}  >64 {:6}", d.max, d.over2, d.over16, d.over64));
        match bound(name) {
            None if d.max > 2 => wrong.push(format!("{name}: {d:?}, where it was within 2")),
            Some(_) if d.max <= 2 => wrong.push(format!("{name}: within 2 now; take it out of `bound`")),
            Some((max, n)) if d.max > max || d.over16 > n => wrong.push(format!("{name}: {d:?}, past ({max}, {n})")),
            _ => {}
        }
    }
    println!("{}", out.join("\n"));
    println!("{} pictures from {}", out.len(), table["chrome"]);
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
