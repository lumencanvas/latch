//! A line of text as Chrome's canvas sets it (the HTML standard's text preparation algorithm,
//! Blink's shaper):
//! - ASCII whitespace becomes spaces;
//! - the text is split into runs of one direction (the bidi algorithm, the canvas's direction
//!   being left to right: an overlay's canvas is in no page), one script (characters common to
//!   scripts take their neighbours'), and one face: a character's is the first of the font's
//!   faces with it, then the platform's fallback (`fonts`); marks, joiners and variation
//!   selectors stay with what they follow;
//! - each run is shaped by HarfBuzz (harfrust) as Blink has it: in 16.16 pixels at the font's
//!   size, with the size as the point size for `trak`, and each glyph's advance as Skia gives
//!   it to HarfBuzz (Core Text's: the face's in whole units, a variable face's rounded, scaled in
//!   single floats and truncated to 16.16).
//!
//! What `measureText` answers ([`TextMetrics`]) is Blink's `TextMetrics`, in its single floats:
//! the font's box from the first face (its ascent and descent rounded, as Skia's metrics are on a
//! Mac, but below 3 pixels), each baseline where Blink puts it, and the ink's box from each
//! glyph's outline (its points' box, as Skia's path bounds are; an empty glyph counts only while
//! nothing has ink). Chrome reaches the ink's box through Core Text (which rounds a variable
//! face's outline its own way) and single floats in an order native doesn't replay: it agrees
//! within 1/4096 of a pixel (only `width` sets a node's layout).
//!
//! A colour glyph (an emoji: an image, not an outline) measures as Chrome measures it, its ink
//! Core Text's box for Apple Color Emoji at 24 pixels and up (the em, an eighth of it below the
//! baseline; Core Text scales its images up below that), rounded out and grown a pixel, as Skia
//! does. Not ported: drawing it (it draws nothing), and `direction`, `letterSpacing` and the
//! other text settings the overlays don't set.

use harfrust::font::glyph::outline::{DrawMemory, DrawOptions, PathSink};
use harfrust::{Buffer, Direction, FontFuncs, GlyphId, Script, ShapeOptions, ShaperFont};
use std::collections::HashMap;
use std::ops::Range;
use tiny_skia::{LineCap, LineJoin, PathBuilder, Stroke};
use unicode_bidi::{BidiInfo, Level};

use crate::font::Font;
use crate::fonts::{Chosen, Fonts};
use crate::state::{TextAlign, TextBaseline};

/// A line of text set in a font.
pub(crate) struct Line {
    /// The faces the glyphs are in: the font's, then any fallback. The first's metrics are the
    /// line's.
    faces: Vec<Chosen>,
    glyphs: Vec<Placed>,
    size: f32,
    pub width: f32,
}

/// A glyph on the line: in `faces[face]`, its origin `x` pixels along and `y` down from the
/// line's start on the baseline.
struct Placed {
    face: usize,
    id: GlyphId,
    x: f32,
    y: f32,
}

/// What `measureText` answers.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct TextMetrics {
    pub width: f64,
    pub actual_bounding_box_left: f64,
    pub actual_bounding_box_right: f64,
    pub actual_bounding_box_ascent: f64,
    pub actual_bounding_box_descent: f64,
    pub font_bounding_box_ascent: f64,
    pub font_bounding_box_descent: f64,
    pub hanging_baseline: f64,
    pub alphabetic_baseline: f64,
    pub ideographic_baseline: f64,
}

/// HarfBuzz positions as Blink asks for them: 16.16 pixels.
const ONE: f32 = 65536.0;

impl Line {
    /// `text` set in `font`.
    pub fn set(fonts: &mut Fonts, font: &Font, text: &str) -> Line {
        let size = font.size as f32;
        let faces = fonts.faces(font);
        let mut line = Line { faces, glyphs: Vec::new(), size, width: 0.0 };
        if line.faces.is_empty() {
            return line;
        }
        let text: String =
            text.chars().map(|c| if matches!(c, '\t' | '\n' | '\x0c' | '\r') { ' ' } else { c }).collect();
        let picks = line.pick_faces(fonts, font, &text);
        let bidi = BidiInfo::new(&text, Some(Level::ltr()));
        let mut pen = 0.0f32;
        for para in &bidi.paragraphs {
            let (levels, runs) = bidi.visual_runs(para, para.range.clone());
            for run in runs {
                let rtl = levels[run.start].is_rtl();
                let mut pieces = segments(&text, run, &picks);
                if rtl {
                    pieces.reverse();
                }
                for (range, script, face) in pieces {
                    pen = line.shape(&text, range, script, rtl, face, pen);
                }
            }
        }
        line.width = pen;
        line
    }

    /// Each character's face on the line (but those that stay with what they follow), adding the
    /// fallback faces it needs.
    fn pick_faces(&mut self, fonts: &mut Fonts, font: &Font, text: &str) -> HashMap<char, usize> {
        let mut picks = HashMap::new();
        let listed = self.faces.len();
        for c in text.chars().filter(|c| !is_attached(*c)) {
            if picks.contains_key(&c) {
                continue;
            }
            let has = |f: &Chosen| f.face.charmap().map_unicode(c).is_some();
            let face = match self.faces[..listed].iter().position(has) {
                Some(i) => i,
                None => {
                    let primary = self.faces[0].family.clone();
                    match fonts.fallback(font, &primary, c).into_iter().find(has) {
                        Some(f) => self.add(f),
                        None => 0,
                    }
                }
            };
            picks.insert(c, face);
        }
        picks
    }

    /// Face `c`'s index on the line, added if it isn't on it yet.
    fn add(&mut self, c: Chosen) -> usize {
        if let Some(i) = self.faces.iter().position(|f| f.family == c.family && f.embolden == c.embolden) {
            return i;
        }
        self.faces.push(c);
        self.faces.len() - 1
    }

    /// Shapes `text[range]` in face `face`, placing its glyphs from `pen`; the pen after.
    fn shape(&mut self, text: &str, range: Range<usize>, script: Script, rtl: bool, face: usize, mut pen: f32) -> f32 {
        let f = &self.faces[face].face;
        let advances = SkiaAdvances { size: f64::from(self.size) };
        let shaper = ShaperFont::new(f).with_scale((self.size * ONE) as i32).with_font_funcs(Some(&advances));
        let mut b = Buffer::new();
        b.set_pre_context(&text[..range.start]);
        b.push_str(&text[range.clone()]);
        b.set_post_context(&text[range.end..]);
        b.set_direction(if rtl { Direction::RightToLeft } else { Direction::LeftToRight });
        b.set_script(Some(script));
        b.guess_segment_properties();
        if harfrust::shape(&shaper, &mut b, ShapeOptions::new().point_size(Some(self.size))).is_err() {
            return pen;
        }
        for (info, pos) in b.glyph_infos().iter().zip(b.glyph_positions()) {
            self.glyphs.push(Placed {
                face,
                id: GlyphId::new(info.glyph_id),
                x: pen + pos.x_offset as f32 / ONE,
                y: -(pos.y_offset as f32) / ONE,
            });
            pen += pos.x_advance as f32 / ONE;
        }
        pen
    }

    /// What `measureText` answers for this line, aligned and on the baseline given.
    pub fn metrics(&self, align: TextAlign, baseline: TextBaseline) -> TextMetrics {
        let Some(first) = self.faces.first() else { return TextMetrics::default() };
        let v = Vertical::of(first, self.size);
        let offset = match align {
            TextAlign::Start | TextAlign::Left => 0.0,
            TextAlign::Center => self.width / 2.0,
            TextAlign::End | TextAlign::Right => self.width,
        };
        let base = v.baseline(baseline);
        let ink = self.ink();
        let f = f64::from;
        TextMetrics {
            width: f(self.width),
            actual_bounding_box_left: f(-ink.left + offset),
            actual_bounding_box_right: f(ink.right - offset),
            actual_bounding_box_ascent: f(-ink.top - base),
            actual_bounding_box_descent: f(ink.bottom + base),
            font_bounding_box_ascent: f(v.ascent - base),
            font_bounding_box_descent: f(v.descent + base),
            hanging_baseline: f(v.hanging() - base),
            alphabetic_baseline: f(-base),
            ideographic_baseline: f(-v.descent - base),
        }
    }

    /// Where `fillText` puts the line's start, from the point given: across for the alignment,
    /// down for the baseline.
    pub fn origin(&self, align: TextAlign, baseline: TextBaseline) -> (f32, f32) {
        let Some(first) = self.faces.first() else { return (0.0, 0.0) };
        let x = match align {
            TextAlign::Start | TextAlign::Left => 0.0,
            TextAlign::Center => -self.width / 2.0,
            TextAlign::End | TextAlign::Right => -self.width,
        };
        (x, Vertical::of(first, self.size).baseline(baseline))
    }

    /// The glyphs' ink from the line's start on the baseline (y down), as Blink unions glyph
    /// boxes: an empty box replaces an empty union and is otherwise left out.
    fn ink(&self) -> Ink {
        let mut ink = Ink::default();
        for g in &self.glyphs {
            let b = self.glyph_box(g);
            if ink.is_empty() {
                ink = b;
            } else if !b.is_empty() {
                ink = Ink {
                    left: ink.left.min(b.left),
                    top: ink.top.min(b.top),
                    right: ink.right.max(b.right),
                    bottom: ink.bottom.max(b.bottom),
                };
            }
        }
        ink
    }

    /// A glyph's box: its outline's points' (the emboldened outline's for a synthetic bold), or an
    /// empty box at its origin.
    fn glyph_box(&self, g: &Placed) -> Ink {
        let c = &self.faces[g.face];
        let at = Ink { left: g.x, top: g.y, right: g.x, bottom: g.y };
        if is_image(c, g.id) {
            // Core Text's box (a hair over the em: 36.0001 at 36), rounded out and grown a pixel in
            // the glyph's own space, then placed.
            let em = self.size + self.size / 65536.0;
            let (top, bottom) = (-(em * 7.0 / 8.0), em / 8.0);
            return Ink {
                left: g.x - 1.0,
                top: g.y + top.floor() - 1.0,
                right: g.x + em.ceil() + 1.0,
                bottom: g.y + bottom.ceil() + 1.0,
            };
        }
        if c.embolden.is_some() {
            return self.glyph_path(g, 0.0, 0.0).map_or(at, |p| {
                let r = p.bounds();
                Ink { left: r.left(), top: r.top(), right: r.right(), bottom: r.bottom() }
            });
        }
        let Some(e) = c.face.glyph_metrics().extents(g.id) else { return at };
        let upem = f32::from(c.face.units_per_em());
        let px = |v: f32| v / upem * self.size;
        let (left, top) = (g.x + px(e.x_bearing), g.y - px(e.y_bearing));
        Ink { left, top, right: left + px(e.width), bottom: top + px(e.height) }
    }

    /// The glyphs' outlines, placed with the line's start at (`x`, `y`) on the baseline.
    pub fn outline(&self, x: f32, y: f32) -> Option<tiny_skia::Path> {
        let mut out = PathBuilder::new();
        for g in &self.glyphs {
            if let Some(p) = self.glyph_path(g, x, y) {
                out.push_path(&p);
            }
        }
        out.finish()
    }

    /// One glyph's outline, emboldened as Skia does a synthetic bold (stroked and filled, mitred),
    /// placed with the line's start at (`x`, `y`).
    fn glyph_path(&self, g: &Placed, x: f32, y: f32) -> Option<tiny_skia::Path> {
        let c = &self.faces[g.face];
        if is_image(c, g.id) {
            return None;
        }
        let outline = c.face.outline_glyphs().get(g.id)?;
        let upem = f32::from(c.face.units_per_em());
        let mut sink = Sink { path: PathBuilder::new(), upem, size: self.size, x: x + g.x, y: y + g.y };
        outline.draw(&DrawOptions::new(), DrawMemory::Scratch, &mut sink).ok()?;
        let path = sink.path.finish()?;
        let Some(per_px) = c.embolden else { return Some(path) };
        let stroke = Stroke {
            width: per_px * self.size,
            miter_limit: 4.0,
            line_cap: LineCap::Butt,
            line_join: LineJoin::Miter,
            dash: None,
        };
        let mut bold = PathBuilder::new();
        bold.push_path(&path);
        if let Some(outline) = path.stroke(&stroke, 1.0) {
            bold.push_path(&outline);
        }
        bold.finish()
    }
}

/// A box, y down; empty when it has no width or no height.
#[derive(Clone, Copy, Default)]
struct Ink {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
}

impl Ink {
    fn is_empty(&self) -> bool {
        self.right <= self.left || self.bottom <= self.top
    }
}

/// Whether glyph `id` of face `c` is an image (an `sbix` or `CBDT` colour bitmap, whose outline,
/// if any, is a placeholder).
fn is_image(c: &Chosen, id: GlyphId) -> bool {
    c.face.bitmap_strikes().select_bitmap(id, None).is_some()
}

/// Glyph advances as Skia gives them to Blink's HarfBuzz: Core Text's (the face's in whole font
/// units, a variable face's rounded), scaled to the size in single floats, truncated to 16.16.
struct SkiaAdvances {
    size: f64,
}

impl FontFuncs for SkiaAdvances {
    fn glyph_h_advance(&self, font: &ShaperFont, glyph: GlyphId) -> i32 {
        let units = font.glyph_metrics().h_advance_exact(glyph).to_f64().round();
        let px = (units * self.size / f64::from(font.units_per_em())) as f32;
        (px * ONE) as i32
    }
}

/// A glyph's outline, in font units, drawn into a tiny-skia path: scaled, flipped (y down) and
/// moved to (`x`, `y`), in single floats.
struct Sink {
    path: PathBuilder,
    upem: f32,
    size: f32,
    x: f32,
    y: f32,
}

impl Sink {
    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (self.x + x / self.upem * self.size, self.y - y / self.upem * self.size)
    }
}

impl PathSink for Sink {
    fn move_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.move_to(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.line_to(x, y);
    }
    fn quad_to(&mut self, cx: f32, cy: f32, x: f32, y: f32) {
        let ((cx, cy), (x, y)) = (self.at(cx, cy), self.at(x, y));
        self.path.quad_to(cx, cy, x, y);
    }
    fn curve_to(&mut self, cx0: f32, cy0: f32, cx1: f32, cy1: f32, x: f32, y: f32) {
        let ((cx0, cy0), (cx1, cy1), (x, y)) = (self.at(cx0, cy0), self.at(cx1, cy1), self.at(x, y));
        self.path.cubic_to(cx0, cy0, cx1, cy1, x, y);
    }
    fn close(&mut self) {
        self.path.close();
    }
}

/// `text[run]` split where the script or the face changes: (range, script, face index).
fn segments(text: &str, run: Range<usize>, picks: &HashMap<char, usize>) -> Vec<(Range<usize>, Script, usize)> {
    let piece = &text[run.clone()];
    let mut out: Vec<(Range<usize>, Script, usize)> = Vec::new();
    for ((i, c), script) in piece.char_indices().zip(resolved_scripts(piece)) {
        let at = run.start + i..run.start + i + c.len_utf8();
        let face = match (picks.get(&c), out.last()) {
            (Some(f), _) => *f,
            (None, Some(last)) => last.2,
            (None, None) => 0,
        };
        match out.last_mut() {
            Some(last) if last.1 == script && last.2 == face => last.0.end = at.end,
            _ => out.push((at, script, face)),
        }
    }
    out
}

/// Combining marks, joiners, variation selectors, emoji modifiers and tags: drawn in the face of
/// what they follow.
fn is_attached(c: char) -> bool {
    let u = c as u32;
    harfrust::unicode::combining_class(u) != 0
        || matches!(u, 0x200C | 0x200D | 0xFE00..=0xFE0F | 0xE0100..=0xE01EF | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F)
        || harfrust::unicode::script(u) == Script::INHERITED
}

/// Each character's script, those common to scripts taking the one before them (or after, at
/// the start).
fn resolved_scripts(run: &str) -> Vec<Script> {
    let raw: Vec<Script> = run.chars().map(|c| harfrust::unicode::script(c as u32)).collect();
    let real = |s: Script| s != Script::COMMON && s != Script::INHERITED && s != Script::UNKNOWN;
    let mut current = raw.iter().copied().find(|s| real(*s)).unwrap_or(Script::COMMON);
    raw.into_iter()
        .map(|s| {
            if real(s) {
                current = s;
            }
            current
        })
        .collect()
}

/// A face's vertical metrics at a size, as Blink keeps them (single floats).
struct Vertical {
    /// Skia's ascent and descent (Core Text's: `hhea`'s), rounded, with Times', Helvetica's and
    /// Courier's ascent grown.
    ascent: f32,
    descent: f32,
    /// The typographic (`OS/2`) ascent and descent made to add up to the size, in 1/64 pixels.
    em_ascent: f32,
    em_descent: f32,
}

impl Vertical {
    fn of(c: &Chosen, size: f32) -> Vertical {
        let m = c.face.metrics();
        let upem = f32::from(m.units_per_em);
        let line = m.hhea_line.or(m.typo_line);
        let (raw_ascent, raw_descent) =
            line.map_or((0.0, 0.0), |l| (l.ascender.to_f32() * size / upem, -l.descender.to_f32() * size / upem));
        // Blink keeps a small font's unrounded, so its baselines stay apart.
        let small = raw_ascent < 3.0 || raw_ascent + raw_descent < 2.0;
        let (mut ascent, descent) =
            if small { (raw_ascent, raw_descent) } else { (raw_ascent.round(), raw_descent.round()) };
        if c.taller {
            ascent += ((ascent + descent) * 0.15 + 0.5).floor();
        }
        let (a, d) = match m.typo_line {
            Some(t) if t.ascender.to_f32() - t.descender.to_f32() > 0.0 => (t.ascender.to_f32(), -t.descender.to_f32()),
            _ => (ascent, descent),
        };
        let units = |v: f32| (v * 64.0).round();
        let em_ascent = units(a * size / (a + d));
        let em_descent = units(size) - em_ascent;
        Vertical { ascent, descent, em_ascent: em_ascent / 64.0, em_descent: em_descent / 64.0 }
    }

    /// The hanging baseline: 80% of the ascent, as Blink has it without a `BASE` table.
    fn hanging(&self) -> f32 {
        (f64::from(self.ascent) * 80.0 / 100.0) as f32
    }

    /// How far below the point given the alphabetic baseline is for `baseline` (Blink's
    /// `GetFontBaseline`).
    fn baseline(&self, baseline: TextBaseline) -> f32 {
        match baseline {
            TextBaseline::Top => self.em_ascent,
            TextBaseline::Hanging => self.hanging(),
            TextBaseline::Middle => (self.em_ascent - self.em_descent) / 2.0,
            TextBaseline::Alphabetic => 0.0,
            TextBaseline::Ideographic => -self.descent,
            TextBaseline::Bottom => -self.em_descent,
        }
    }
}
