//! `text-3d` (src/renderer/registry/3d/text-3d/node.ts): words as solid letters, three's
//! `TextGeometry` from a font's outlines (services/visual/fonts.ts), lined up on the baseline.
//!
//! The built-in font (JetBrains Mono, SIL OFL 1.1: `fonts/OFL.txt`) is compiled in, where the app
//! fetches it on first use; the app's recorders load it before they start (`node.vectors.ts`), so
//! both begin with it. A Font URL is fetched once it has stayed the same 600 ms, as the app does,
//! and a failed one is tried again after 10 s. Fonts are kept by URL for every Text 3D, as the
//! app's module keeps them.
//!
//! What isn't the app's: a font with CFF outlines (an OTF) is refused here, and a malformed font
//! fails here only as far as Text 3D reads it (the app's opentype.js also reads its name, OS/2 and
//! layout tables).

mod earcut;
mod extrude;
mod font;
mod shape;

use std::collections::HashMap;

use crate::three3d::primitive_with;
use extrude::{Geometry, Options, extrude, normalize_all};
use font::{Font, TypefaceGlyph};
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::three::Three;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string, to_js_string};
use latch_value::{Value, json};
use shape::ShapePath;

/// Its colour goes through `Math.pow` (sRGB to linear), V8's against libm's; its geometry's
/// arrays are compared exactly (hashed).
pub const NODES: &[Ported] = &[Ported::new::<Text3d>("text-3d").parity(Parity::Ulps(4))];

/// The built-in font's file, as the app bundles it (`@fontsource/jetbrains-mono` 5.3.0).
const BUILTIN: &[u8] = include_bytes!("../../fonts/jetbrains-mono-latin-400-normal.woff");

/// A failed font is tried again after this long (`RETRY_MS`).
const RETRY_MS: f64 = 10_000.0;
/// A font URL is fetched once it has stayed the same this long (`SETTLE_MS`).
const SETTLE_MS: f64 = 600.0;

/// `isFontUrl`: '' (the built-in one) or a whole address (`/^(https?:|blob:|data:)/i`).
fn is_font_url(url: &str) -> bool {
    let head = url.as_bytes().iter().take(6).map(u8::to_ascii_lowercase).collect::<Vec<_>>();
    url.is_empty() || [&b"http:"[..], b"https:", b"blob:", b"data:"].iter().any(|p| head.starts_with(p))
}

/// A loaded font, its typeface glyphs made as characters are asked for (`ensure`).
pub struct Typeface {
    font: Font,
    glyphs: HashMap<char, TypefaceGlyph>,
}

impl Typeface {
    /// `ensure(text)`: a glyph for each character but a new line.
    fn ensure(&mut self, text: &str) -> Result<(), String> {
        for ch in text.chars() {
            if ch == '\n' || self.glyphs.contains_key(&ch) {
                continue;
            }
            let g = self.font.typeface_glyph(ch)?;
            self.glyphs.insert(ch, g);
        }
        Ok(())
    }
}

/// A font by URL: loaded, or why not and when that was seen.
enum Entry {
    Loaded(Box<Typeface>),
    Failed { message: String, at: Option<f64> },
}

/// The fonts of every Text 3D (the app module's `fonts`, `failedAt` and `loading`).
#[derive(Default)]
pub struct Fonts {
    fonts: HashMap<String, Entry>,
    loading: HashMap<String, Ticket>,
}

/// `fetch(src)`: no init.
fn request(url: &str) -> Request {
    Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    }
}

/// `typefaceFor(parse(bytes))`.
fn typeface(bytes: &[u8]) -> Result<Typeface, String> {
    Ok(Typeface { font: Font::parse(bytes)?, glyphs: HashMap::new() })
}

impl Fonts {
    /// Loads that have ended, settled (`fonts.set`, `loading.delete`): the browser's promise
    /// reactions, before the frame.
    fn pump(&mut self, net: &mut dyn Net) {
        let mut done: Vec<(String, Fetched)> =
            self.loading.iter().filter_map(|(url, t)| net.fetched(*t).map(|f| (url.clone(), f))).collect();
        done.sort_by(|a, b| a.0.cmp(&b.0));
        for (url, f) in done {
            self.loading.remove(&url);
            let entry = match f {
                Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => match typeface(&body) {
                    Ok(t) => Entry::Loaded(Box::new(t)),
                    Err(message) => Entry::Failed { message, at: None },
                },
                Fetched::Response { status, .. } => {
                    Entry::Failed { message: format!("Font not found ({})", number_to_string(status)), at: None }
                }
                Fetched::Failed(message) => Entry::Failed { message, at: None },
                // The app gives no timeout.
                Fetched::TimedOut => Entry::Failed { message: "This operation was aborted".into(), at: None },
            };
            self.fonts.insert(url, entry);
        }
    }

    /// When the failures just settled were seen: `failedAt.set(url, Date.now())` ran in their
    /// reactions, before the frame, on the frame's clock (its first reading, the node's `now`).
    fn stamp(&mut self, now: f64) {
        for e in self.fonts.values_mut() {
            if let Entry::Failed { at: at @ None, .. } = e {
                *at = Some(now);
            }
        }
    }

    /// `fontFor(url)`: the font, why not, or nothing yet (its load started if it hasn't).
    fn font_for(&mut self, net: Option<&mut dyn Net>, url: &str, mut date_now: impl FnMut() -> f64) -> Got {
        if let Some(Entry::Failed { at, .. }) = self.fonts.get(url)
            && date_now() - at.unwrap_or(0.0) > RETRY_MS
        {
            self.fonts.remove(url);
        }
        match self.fonts.get(url) {
            Some(Entry::Loaded(_)) => return Got::Font,
            Some(Entry::Failed { message, .. }) => return Got::Error(message.clone()),
            None => {}
        }
        if self.loading.contains_key(url) {
            return Got::Pending;
        }
        if url.is_empty() {
            // Compiled in: ready at once, as the app's is once its recorders have loaded it.
            return match typeface(BUILTIN) {
                Ok(t) => {
                    self.fonts.insert(String::new(), Entry::Loaded(Box::new(t)));
                    Got::Font
                }
                Err(message) => {
                    self.fonts.insert(String::new(), Entry::Failed { message: message.clone(), at: None });
                    Got::Error(message)
                }
            };
        }
        if let Some(net) = net {
            let t = net.fetch(request(url));
            self.loading.insert(url.to_owned(), t);
        }
        Got::Pending
    }
}

impl Shared for Fonts {
    fn between_frames(&mut self, net: &mut dyn Net, _now_ms: f64) {
        self.pump(net);
    }
}

/// What `fontFor` gave.
enum Got {
    Font,
    Error(String),
    Pending,
}

/// `s.slice(0, n)` in UTF-16 units. (A pair cut in half: the app draws its half as the font's
/// missing glyph; a Rust string can't hold it, so it's dropped here.)
fn slice_utf16(s: &str, n: usize) -> String {
    let mut units = 0;
    let mut out = String::new();
    for ch in s.chars() {
        units += ch.len_utf16();
        if units > n {
            break;
        }
        out.push(ch);
    }
    out
}

/// What the letters are made of.
struct Letters<'a> {
    text: &'a str,
    size: f64,
    depth: f64,
    align: &'a str,
    bevel: bool,
    segments: f64,
}

/// `new TextGeometry(text, {...})`, its box's chosen edge (or middle) moved to x 0 and its depth
/// centred (`translate`).
fn letters(face: &mut Typeface, l: &Letters<'_>) -> Result<Geometry, String> {
    face.ensure(l.text)?;
    let (y_min, y_max, underline) = face.font.line_metrics();
    // `createPaths`: a path per character; a new line goes down by the font's box and underline.
    let scale = l.size / 1000.0;
    let line_height = (y_max - y_min + underline) * scale;
    let (mut ox, mut oy) = (0.0, 0.0);
    let mut shapes = Vec::new();
    for ch in l.text.chars() {
        if ch == '\n' {
            ox = 0.0;
            oy -= line_height;
            continue;
        }
        let g = &face.glyphs[&ch];
        let path = ShapePath::from_outline(&g.outline, scale, ox, oy);
        ox += g.ha * scale;
        shapes.extend(path.to_shapes());
    }
    let mut g = extrude(
        &shapes,
        &Options {
            curve_segments: l.segments,
            depth: l.depth,
            bevel_enabled: l.bevel,
            bevel_thickness: js_min(l.depth * 0.4, l.size * 0.04),
            bevel_size: l.size * 0.03,
            bevel_segments: 3.0,
        },
    );
    // `computeBoundingBox()` over the stored positions.
    let (mut min_x, mut max_x) = (f64::INFINITY, f64::NEG_INFINITY);
    for p in g.position.chunks(3) {
        min_x = js_min(min_x, f64::from(p[0]));
        max_x = js_max(max_x, f64::from(p[0]));
    }
    let x = match l.align {
        "left" => -min_x,
        "right" => -max_x,
        _ => -(min_x + max_x) / 2.0,
    };
    let z = -l.depth / 2.0;
    // `applyMatrix4(makeTranslation(x, 0, z))` as `Vector3.applyMatrix4` does it.
    for p in g.position.chunks_mut(3) {
        let (px, py, pz) = (f64::from(p[0]), f64::from(p[1]), f64::from(p[2]));
        let w = 1.0 / (0.0 * px + 0.0 * py + 0.0 * pz + 1.0);
        p[0] = ((px + 0.0 * py + 0.0 * pz + x) * w) as f32;
        p[1] = ((0.0 * px + py + 0.0 * pz + 0.0) * w) as f32;
        p[2] = ((0.0 * px + 0.0 * py + pz + z) * w) as f32;
    }
    // The normals through its normal matrix (the identity) and normalised again.
    for n in g.normal.chunks_mut(3) {
        let (nx, ny, nz) = (f64::from(n[0]), f64::from(n[1]), f64::from(n[2]));
        n[0] = (nx + 0.0 * ny + 0.0 * nz) as f32;
        n[1] = (0.0 * nx + ny + 0.0 * nz) as f32;
        n[2] = (0.0 * nx + 0.0 * ny + nz) as f32;
    }
    normalize_all(&mut g.normal);
    Ok(g)
}

/// Text 3D: what its Font URL has been since when (`typed`).
#[derive(Default)]
pub struct Text3d {
    typed: Option<(String, f64)>,
}

impl Node for Text3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let text = slice_utf16(
            &match ctx.input("text") {
                Value::Undefined | Value::Null => ctx.str("text", "LATCH"),
                v => to_js_string(v),
            },
            2000,
        );
        let url = js_trim(&ctx.str("font", "")).to_owned();
        let size = {
            let n = ctx.num("size", 0.5);
            js_min(100.0, js_max(0.01, if n == 0.0 || n.is_nan() { 0.5 } else { n }))
        };
        let depth = js_min(100.0, js_max(0.0, ctx.num("depth", 0.12)));
        let align = ctx.str("align", "center");
        let bevel = ctx.bool("bevel", false);
        let segments = {
            let n = ctx.num("curveSegments", 6.0);
            js_round(js_min(32.0, js_max(1.0, if n == 0.0 || n.is_nan() { 1.0 } else { n })))
        };

        // Only a whole URL, and only once it has stopped changing.
        let now = ctx.date_now();
        let since = match &self.typed {
            Some((u, s)) if *u == url => *s,
            _ => {
                self.typed = Some((url.clone(), now));
                now
            }
        };
        let settled = url.is_empty() || now - since >= SETTLE_MS;
        let got = if !is_font_url(&url) {
            Got::Error("Font URL must be a full address (https://…)".into())
        } else if settled {
            let (fonts, mut net, mut clock) = ctx.shared_net::<Fonts>();
            if let Some(n) = net.as_deref_mut() {
                fonts.pump(n);
            }
            fonts.stamp(now);
            fonts.font_for(net, &url, || clock.as_deref_mut().map_or(now, |c| c.date_now()))
        } else {
            Got::Pending
        };

        let mut out = Outputs::new();
        if let Got::Error(m) = &got {
            out.insert("_error".into(), Value::Str(format!("Font: {m}")));
        }
        let ready = matches!(got, Got::Font);
        let key = if ready {
            let parts = vec![
                Value::Str(text.clone()),
                Value::Str(url.clone()),
                Value::Num(size),
                Value::Num(depth),
                Value::Str(align.clone()),
                Value::Bool(bevel),
                Value::Num(segments),
            ];
            json::stringify(&Value::array(parts)).unwrap_or_default()
        } else {
            "empty".to_owned()
        };

        // The font, out of the shared map while the mesh's geometry may be made with it.
        let mut face = if ready && !js_trim(&text).is_empty() {
            match ctx.shared::<Fonts>().fonts.remove(&url) {
                Some(Entry::Loaded(f)) => Some(f),
                Some(other) => {
                    ctx.shared::<Fonts>().fonts.insert(url.clone(), other);
                    None
                }
                None => None,
            }
        } else {
            None
        };
        let l = Letters { text: &text, size, depth, align: &align, bevel, segments };
        let made = primitive_with(ctx, key, false, |three: &mut Three| match face.as_deref_mut() {
            Some(f) => {
                let g = letters(f, &l).map_err(NodeError::new)?;
                let groups: Vec<[f64; 3]> = g.groups.iter().map(|&(s, c, m)| [s as f64, c as f64, m as f64]).collect();
                Ok(three.attribute_geometry(
                    "TextGeometry",
                    vec![("position", 3, g.position), ("uv", 2, g.uv), ("normal", 3, g.normal)],
                    &groups,
                ))
            }
            None => Ok(three.attribute_geometry("BufferGeometry", Vec::new(), &[])),
        });
        if let Some(f) = face {
            ctx.shared::<Fonts>().fonts.insert(url, Entry::Loaded(f));
        }
        out.extend(made?);
        Ok(out)
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        self.typed = None;
    }
}
