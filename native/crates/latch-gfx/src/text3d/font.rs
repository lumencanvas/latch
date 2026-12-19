//! A font file read as opentype.js 2.0 reads it (`parse`), for what Text 3D takes from it: each
//! character's TrueType outline and advance, the head table's box and the post table's underline
//! (services/visual/fonts.ts turns those into three's typeface glyphs). TTF and WOFF (its tables
//! inflated); a CFF outline (an OTF) isn't read here yet.

use std::collections::HashMap;

use super::shape::Pen;
use latch_value::number::js_round;

/// What a read past the end throws (V8's `DataView`).
const OUT_OF_BOUNDS: &str = "Offset is outside the bounds of the DataView";

/// Big-endian reads that fail as a `DataView`'s do.
struct Bytes<'a>(&'a [u8]);

impl Bytes<'_> {
    fn u8(&self, at: usize) -> Result<u8, String> {
        self.0.get(at).copied().ok_or_else(|| OUT_OF_BOUNDS.to_owned())
    }
    fn i8(&self, at: usize) -> Result<i8, String> {
        Ok(self.u8(at)? as i8)
    }
    fn u16(&self, at: usize) -> Result<u16, String> {
        Ok(u16::from_be_bytes([self.u8(at)?, self.u8(at + 1)?]))
    }
    fn i16(&self, at: usize) -> Result<i16, String> {
        Ok(self.u16(at)? as i16)
    }
    fn u32(&self, at: usize) -> Result<u32, String> {
        Ok(u32::from_be_bytes([self.u8(at)?, self.u8(at + 1)?, self.u8(at + 2)?, self.u8(at + 3)?]))
    }
    /// `getTag`: four bytes as `String.fromCharCode(getInt8(i))`.
    fn tag(&self, at: usize) -> Result<String, String> {
        let mut s = String::new();
        for i in at..at + 4 {
            let b = self.i8(i)?;
            // `fromCharCode` takes the code unit mod 2^16: a negative byte is U+FF80..U+FFFF.
            s.push(char::from_u32(u32::from(b as u16)).unwrap_or('\u{fffd}'));
        }
        Ok(s)
    }
}

/// A table's place: its own bytes (a WOFF's inflated) or a range of the file's.
struct Table {
    data: Vec<u8>,
}

/// One glyph as the glyf table has it.
#[derive(Clone, Debug)]
enum Glyf {
    /// No outline (loca's offsets equal).
    Empty,
    Simple(Vec<Point>),
    Composite(Vec<Component>),
}

#[derive(Clone, Copy, Debug)]
struct Point {
    x: f64,
    y: f64,
    on_curve: bool,
    last_of_contour: bool,
}

#[derive(Clone, Debug)]
struct Component {
    glyph_index: usize,
    x_scale: f64,
    scale01: f64,
    scale10: f64,
    y_scale: f64,
    dx: f64,
    dy: f64,
    matched: Option<(usize, usize)>,
}

/// A read font.
pub struct Font {
    pub units_per_em: f64,
    pub head_y_min: f64,
    pub head_y_max: f64,
    pub underline_thickness: Option<f64>,
    cmap: HashMap<u32, usize>,
    glyf: Vec<u8>,
    loca: Vec<usize>,
    num_glyphs: usize,
    advance: Vec<f64>,
    /// Glyph points once built (a composite's are its components', placed).
    points: HashMap<usize, Option<Vec<Point>>>,
}

/// A typeface glyph (`typefaceGlyph`): its advance and outline, scaled to the typeface's units and
/// rounded.
#[derive(Clone, Debug)]
pub struct TypefaceGlyph {
    pub ha: f64,
    pub outline: Vec<Pen>,
}

/// `uncompressTable` of a WOFF table: inflated past its zlib header into a buffer of the recorded
/// length (tinf drops what's past it; what's short stays 0, so the length check can't fail).
fn inflate(data: &[u8], offset: usize, comp_len: usize, orig_len: usize) -> Result<Vec<u8>, String> {
    // `new Uint8Array(data.buffer, offset + 2, compLength - 2)`, as V8 refuses one.
    let len = comp_len as i64 - 2;
    let start = offset + 2;
    if len < 0 || start as i64 + len > data.len() as i64 {
        return Err(format!("Invalid typed array length: {len}"));
    }
    let src = &data[start..start + len as usize];
    let mut out = match miniz_oxide::inflate::decompress_to_vec_with_limit(src, orig_len) {
        Ok(out) => out,
        // Full: tinf goes on writing nowhere (a stream that breaks after it isn't caught here).
        Err(e) if e.status == miniz_oxide::inflate::TINFLStatus::HasMoreOutput => e.output,
        Err(_) => return Err("Data error".to_owned()),
    };
    out.resize(orig_len, 0);
    Ok(out)
}

/// `parseVersion()`: the major, and the minor as tenths of 0x1000.
fn version(b: &Bytes<'_>, at: usize) -> Result<f64, String> {
    Ok(f64::from(b.u16(at)?) + f64::from(b.u16(at + 2)?) / 4096.0 / 10.0)
}

/// Mac Roman's upper half (opentype's `eightBitMacEncodings.macintosh`).
const MAC_ROMAN: &str = "\u{C4}\u{C5}\u{C7}\u{C9}\u{D1}\u{D6}\u{DC}\u{E1}\u{E0}\u{E2}\u{E4}\u{E3}\u{E5}\u{E7}\u{E9}\u{E8}\u{EA}\u{EB}\u{ED}\u{EC}\u{EE}\u{EF}\u{F1}\u{F3}\u{F2}\u{F4}\u{F6}\u{F5}\u{FA}\u{F9}\u{FB}\u{FC}\u{2020}\u{B0}\u{A2}\u{A3}\u{A7}\u{2022}\u{B6}\u{DF}\u{AE}\u{A9}\u{2122}\u{B4}\u{A8}\u{2260}\u{C6}\u{D8}\u{221E}\u{B1}\u{2264}\u{2265}\u{A5}\u{B5}\u{2202}\u{2211}\u{220F}\u{3C0}\u{222B}\u{AA}\u{BA}\u{3A9}\u{E6}\u{F8}\u{BF}\u{A1}\u{AC}\u{221A}\u{192}\u{2248}\u{2206}\u{AB}\u{BB}\u{2026}\u{A0}\u{C0}\u{C3}\u{D5}\u{152}\u{153}\u{2013}\u{2014}\u{201C}\u{201D}\u{2018}\u{2019}\u{F7}\u{25CA}\u{FF}\u{178}\u{2044}\u{20AC}\u{2039}\u{203A}\u{FB01}\u{FB02}\u{2021}\u{B7}\u{201A}\u{201E}\u{2030}\u{C2}\u{CA}\u{C1}\u{CB}\u{C8}\u{CD}\u{CE}\u{CF}\u{CC}\u{D3}\u{D4}\u{F8FF}\u{D2}\u{DA}\u{DB}\u{D9}\u{131}\u{2C6}\u{2DC}\u{AF}\u{2D8}\u{2D9}\u{2DA}\u{B8}\u{2DD}\u{2DB}\u{2C7}";

/// The Mac languages whose own 8-bit encoding opentype uses (`macLanguageEncodings`).
const MAC_LANGUAGES: [i64; 15] = [15, 17, 18, 24, 25, 26, 27, 28, 30, 37, 38, 39, 40, 143, 146];

impl Font {
    /// `opentype.parse(buffer)`, as far as Text 3D reads the font.
    pub fn parse(file: &[u8]) -> Result<Font, String> {
        let b = Bytes(file);
        let signature = b.tag(0)?;
        let truetype_sig = signature == "\u{0}\u{1}\u{0}\u{0}" || signature == "true" || signature == "typ1";
        // (tag, offset, compressed length, length, compressed)
        let mut entries: Vec<(String, usize, usize, usize, bool)> = Vec::new();
        if truetype_sig || signature == "OTTO" {
            let n = usize::from(b.u16(4)?);
            for i in 0..n {
                let p = 12 + i * 16;
                let tag = b.tag(p)?;
                let offset = b.u32(p + 8)? as usize;
                let length = b.u32(p + 12)? as usize;
                entries.push((tag, offset, length, length, false));
            }
        } else if signature == "wOFF" {
            let flavor = b.tag(4)?;
            if flavor != "\u{0}\u{1}\u{0}\u{0}" && flavor != "OTTO" {
                return Err(format!("Unsupported OpenType flavor {signature}"));
            }
            let n = usize::from(b.u16(12)?);
            for i in 0..n {
                let p = 44 + i * 20;
                let tag = b.tag(p)?;
                let offset = b.u32(p + 4)? as usize;
                let comp = b.u32(p + 8)? as usize;
                let orig = b.u32(p + 12)? as usize;
                entries.push((tag, offset, comp, orig, comp < orig));
            }
        } else if signature == "wOF2" {
            return Err("WOFF2 require an external decompressor library, see examples at: https://github.com/opentypejs/opentype.js/issues/183#issuecomment-1147228025".to_owned());
        } else {
            return Err(format!("Unsupported OpenType signature {signature}"));
        }
        let table = |e: &(String, usize, usize, usize, bool)| -> Result<Table, String> {
            if e.4 {
                Ok(Table { data: inflate(file, e.1, e.2, e.3)? })
            } else {
                // The file's own bytes from the offset (a DataView over the whole buffer).
                Ok(Table { data: file.get(e.1..).map(<[u8]>::to_vec).unwrap_or_default() })
            }
        };

        let mut font = Font {
            units_per_em: 0.0,
            head_y_min: 0.0,
            head_y_max: 0.0,
            underline_thickness: None,
            cmap: HashMap::new(),
            glyf: Vec::new(),
            loca: Vec::new(),
            num_glyphs: 0,
            advance: Vec::new(),
            points: HashMap::new(),
        };
        let mut index_to_loc_format = None;
        let mut has_head = false;
        let mut number_of_h_metrics = 0usize;
        let (mut glyf_entry, mut loca_entry, mut hmtx_entry, mut name, mut cff) = (None, None, None, false, false);
        let (mut has_cmap, mut has_post) = (false, false);
        for e in &entries {
            match e.0.as_str() {
                "cmap" => {
                    font.cmap = parse_cmap(&table(e)?.data)?;
                    has_cmap = true;
                }
                "head" => {
                    let t = table(e)?;
                    let h = Bytes(&t.data);
                    if h.u32(12)? != 0x5F0F_3CF5 {
                        return Err("Font header has wrong magic number.".to_owned());
                    }
                    font.units_per_em = f64::from(h.u16(18)?);
                    font.head_y_min = f64::from(h.i16(38)?);
                    font.head_y_max = f64::from(h.i16(42)?);
                    index_to_loc_format = Some(h.i16(50)?);
                    // `glyphDataFormat`, the last field it reads.
                    h.i16(52)?;
                    has_head = true;
                }
                "hhea" => {
                    let t = table(e)?;
                    number_of_h_metrics = usize::from(Bytes(&t.data).u16(34)?);
                }
                "maxp" => {
                    let t = table(e)?;
                    let m = Bytes(&t.data);
                    let v = version(&m, 0)?;
                    font.num_glyphs = usize::from(m.u16(4)?);
                    // Version 1 lists thirteen limits more, to `maxComponentDepth`.
                    if v == 1.0 {
                        m.u16(30)?;
                    }
                }
                "post" => {
                    let t = table(e)?;
                    font.underline_thickness = Some(f64::from(parse_post(&t.data)?));
                    has_post = true;
                }
                "name" => name = true,
                "glyf" => glyf_entry = Some(e),
                "loca" => loca_entry = Some(e),
                "hmtx" => hmtx_entry = Some(e),
                "CFF " | "CFF2" => cff = true,
                _ => {}
            }
        }
        // `uncompressTable(data, nameTableEntry)` with none.
        if !name {
            return Err("Cannot read properties of undefined (reading 'compression')".to_owned());
        }
        if let (Some(g), Some(l)) = (glyf_entry, loca_entry) {
            let lt = table(l)?;
            let lb = Bytes(&lt.data);
            let short = index_to_loc_format == Some(0);
            for i in 0..=font.num_glyphs {
                font.loca.push(if short { usize::from(lb.u16(i * 2)?) * 2 } else { lb.u32(i * 4)? as usize });
            }
            font.glyf = table(g)?.data;
        } else if cff {
            return Err("Text 3D reads TrueType outlines natively; this font's are CFF (an OTF)".to_owned());
        } else {
            return Err("Font doesn't contain TrueType, CFF or CFF2 outlines.".to_owned());
        }
        let Some(h) = hmtx_entry else {
            return Err("Cannot read properties of undefined (reading 'compression')".to_owned());
        };
        let ht = table(h)?;
        let hb = Bytes(&ht.data);
        let mut advance = 0.0;
        for i in 0..font.num_glyphs {
            if i < number_of_h_metrics {
                advance = f64::from(hb.u16(i * 4)?);
                // `leftSideBearing`.
                hb.i16(i * 4 + 2)?;
            }
            font.advance.push(advance);
        }
        // `addGlyphNames`: each character's glyph told its code (one past the font's glyphs is
        // undefined), then each glyph its name from the post table.
        if !has_cmap {
            return Err("Cannot read properties of undefined (reading 'glyphIndexMap')".to_owned());
        }
        if font.cmap.values().any(|&g| g >= font.num_glyphs) {
            return Err("Cannot read properties of undefined (reading 'addUnicode')".to_owned());
        }
        if !has_post && font.num_glyphs > 0 {
            return Err("Cannot read properties of undefined (reading 'names')".to_owned());
        }
        // `typefaceFor` reads `font.tables.head.xMin`.
        if !has_head {
            return Err("Cannot read properties of undefined (reading 'xMin')".to_owned());
        }
        Ok(font)
    }

    /// `font.charToGlyph(ch)`'s index: the cmap's, or 0 (.notdef). (Every index the cmap gives
    /// is one of the font's: `parse` refuses a font whose cmap points past them.)
    fn glyph_index(&self, ch: char) -> usize {
        self.cmap.get(&(ch as u32)).copied().unwrap_or(0)
    }

    /// One glyph's glyf entry (`parseGlyph`).
    fn glyf(&self, index: usize) -> Result<Glyf, String> {
        let (Some(&start), Some(&next)) = (self.loca.get(index), self.loca.get(index + 1)) else {
            return Ok(Glyf::Empty);
        };
        if start == next {
            return Ok(Glyf::Empty);
        }
        let b = Bytes(&self.glyf);
        let mut p = start;
        let contours = b.i16(p)?;
        p += 10;
        if contours > 0 {
            let mut ends = Vec::new();
            for _ in 0..contours {
                ends.push(usize::from(b.u16(p)?));
                p += 2;
            }
            let instructions = usize::from(b.u16(p)?);
            p += 2;
            // Read a byte at a time: the first past the end throws.
            if instructions > 0 {
                b.u8(p + instructions - 1)?;
            }
            p += instructions;
            let count = ends.last().map_or(0, |e| e + 1);
            let mut flags: Vec<u8> = Vec::new();
            let mut i = 0;
            while i < count {
                let flag = b.u8(p)?;
                p += 1;
                flags.push(flag);
                if flag & 8 > 0 {
                    let repeat = b.u8(p)?;
                    p += 1;
                    for _ in 0..repeat {
                        flags.push(flag);
                        i += 1;
                    }
                }
                i += 1;
            }
            if flags.len() != count {
                return Err("Bad flags.".to_owned());
            }
            let mut points: Vec<Point> = (0..count)
                .map(|i| Point { x: 0.0, y: 0.0, on_curve: flags[i] & 1 != 0, last_of_contour: ends.contains(&i) })
                .collect();
            let coord = |p: &mut usize, flag: u8, prev: f64, short: u8, same: u8| -> Result<f64, String> {
                if flag & short > 0 {
                    let v = f64::from(b.u8(*p)?);
                    *p += 1;
                    Ok(prev + if flag & same == 0 { -v } else { v })
                } else if flag & same > 0 {
                    Ok(prev)
                } else {
                    let v = f64::from(b.i16(*p)?);
                    *p += 2;
                    Ok(prev + v)
                }
            };
            let mut px = 0.0;
            for i in 0..count {
                px = coord(&mut p, flags[i], px, 2, 16)?;
                points[i].x = px;
            }
            let mut py = 0.0;
            for i in 0..count {
                py = coord(&mut p, flags[i], py, 4, 32)?;
                points[i].y = py;
            }
            Ok(Glyf::Simple(points))
        } else if contours == 0 {
            Ok(Glyf::Simple(Vec::new()))
        } else {
            let mut components = Vec::new();
            loop {
                let flags = b.u16(p)?;
                let glyph_index = usize::from(b.u16(p + 2)?);
                p += 4;
                let mut c = Component {
                    glyph_index,
                    x_scale: 1.0,
                    scale01: 0.0,
                    scale10: 0.0,
                    y_scale: 1.0,
                    dx: 0.0,
                    dy: 0.0,
                    matched: None,
                };
                if flags & 1 > 0 {
                    if flags & 2 > 0 {
                        c.dx = f64::from(b.i16(p)?);
                        c.dy = f64::from(b.i16(p + 2)?);
                    } else {
                        c.matched = Some((usize::from(b.u16(p)?), usize::from(b.u16(p + 2)?)));
                    }
                    p += 4;
                } else {
                    if flags & 2 > 0 {
                        c.dx = f64::from(b.i8(p)?);
                        c.dy = f64::from(b.i8(p + 1)?);
                    } else {
                        c.matched = Some((usize::from(b.u8(p)?), usize::from(b.u8(p + 1)?)));
                    }
                    p += 2;
                }
                let f2 = |at: usize| -> Result<f64, String> { Ok(f64::from(b.i16(at)?) / 16384.0) };
                if flags & 8 > 0 {
                    c.x_scale = f2(p)?;
                    c.y_scale = c.x_scale;
                    p += 2;
                } else if flags & 64 > 0 {
                    c.x_scale = f2(p)?;
                    c.y_scale = f2(p + 2)?;
                    p += 4;
                } else if flags & 128 > 0 {
                    c.x_scale = f2(p)?;
                    c.scale01 = f2(p + 2)?;
                    c.scale10 = f2(p + 4)?;
                    c.y_scale = f2(p + 6)?;
                    p += 8;
                }
                components.push(c);
                if flags & 32 == 0 {
                    // Instructions follow the last component when it says so.
                    if flags & 256 > 0 {
                        let n = usize::from(b.u16(p)?);
                        if n > 0 {
                            b.u8(p + 2 + n - 1)?;
                        }
                    }
                    break;
                }
            }
            Ok(Glyf::Composite(components))
        }
    }

    /// A glyph's points once its path is built (`glyph.points`): `None` for one with no outline.
    fn built_points(&mut self, index: usize, resolving: &mut Vec<usize>) -> Result<Option<Vec<Point>>, String> {
        if let Some(p) = self.points.get(&index) {
            return Ok(p.clone());
        }
        let points = match self.glyf(index)? {
            Glyf::Empty => None,
            Glyf::Simple(p) => Some(p),
            Glyf::Composite(components) => {
                resolving.push(index);
                let mut points: Vec<Point> = Vec::new();
                for c in &components {
                    if resolving.contains(&c.glyph_index) {
                        continue;
                    }
                    // `glyphs.get(i)`: one past the font's glyphs throws reading `getPath`.
                    if c.glyph_index >= self.num_glyphs {
                        resolving.retain(|&r| r != index);
                        return Err("Cannot read properties of undefined (reading 'getPath')".to_owned());
                    }
                    let Some(cp) = self.built_points(c.glyph_index, resolving)? else { continue };
                    let transformed = match c.matched {
                        None => transform(&cp, c, c.dx, c.dy),
                        Some((a, b)) => {
                            if a + 1 > points.len() || b + 1 > cp.len() {
                                resolving.retain(|&r| r != index);
                                return Err("Matched points out of range in undefined".to_owned());
                            }
                            let first = points[a];
                            let second = transform(&cp[b..=b], c, 0.0, 0.0)[0];
                            transform(&cp, c, first.x - second.x, first.y - second.y)
                        }
                    };
                    points.extend(transformed);
                }
                resolving.retain(|&r| r != index);
                Some(points)
            }
        };
        self.points.insert(index, points.clone());
        Ok(points)
    }

    /// `typefaceGlyph(font.charToGlyph(ch), scale)`: the glyph's path (`getPath(points)`) in the
    /// typeface's units, rounded, and its advance.
    pub fn typeface_glyph(&mut self, ch: char) -> Result<TypefaceGlyph, String> {
        let scale = 100_000.0 / (if self.units_per_em != 0.0 { self.units_per_em } else { 2048.0 } * 72.0);
        let index = self.glyph_index(ch);
        let points = self.built_points(index, &mut Vec::new())?;
        let r = |v: f64| js_round(v * scale) + 0.0;
        let mut outline = Vec::new();
        if let Some(points) = points {
            // `getContours`: points up to each contour's last.
            let mut contours: Vec<Vec<Point>> = Vec::new();
            let mut current = Vec::new();
            for p in points {
                current.push(p);
                if p.last_of_contour {
                    contours.push(std::mem::take(&mut current));
                }
            }
            if !current.is_empty() {
                return Err("There are still points left in the current contour.".to_owned());
            }
            for contour in contours {
                let n = contour.len();
                let mut curr = contour[n - 1];
                let mut next = contour[0];
                if curr.on_curve {
                    outline.push(Pen::Move(r(curr.x), r(curr.y)));
                } else if next.on_curve {
                    outline.push(Pen::Move(r(next.x), r(next.y)));
                } else {
                    outline.push(Pen::Move(r((curr.x + next.x) * 0.5), r((curr.y + next.y) * 0.5)));
                }
                for i in 0..n {
                    curr = next;
                    next = contour[(i + 1) % n];
                    if curr.on_curve {
                        outline.push(Pen::Line(r(curr.x), r(curr.y)));
                    } else {
                        let (nx, ny) = if next.on_curve {
                            (next.x, next.y)
                        } else {
                            ((curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5)
                        };
                        outline.push(Pen::Quad(r(nx), r(ny), r(curr.x), r(curr.y)));
                    }
                }
            }
        }
        let advance = self.advance.get(index).copied().unwrap_or(0.0);
        Ok(TypefaceGlyph { ha: r(advance), outline })
    }

    /// The typeface's scaled `boundingBox.yMin`/`yMax` and `underlineThickness`, rounded.
    pub fn line_metrics(&self) -> (f64, f64, f64) {
        let scale = 100_000.0 / (if self.units_per_em != 0.0 { self.units_per_em } else { 2048.0 } * 72.0);
        let r = |v: f64| js_round(v * scale) + 0.0;
        (r(self.head_y_min), r(self.head_y_max), r(self.underline_thickness.unwrap_or(0.0)))
    }
}

/// `transformPoints(points, transform)` with the given offset.
fn transform(points: &[Point], c: &Component, dx: f64, dy: f64) -> Vec<Point> {
    points
        .iter()
        .map(|p| Point {
            x: c.x_scale * p.x + c.scale10 * p.y + dx,
            y: c.scale01 * p.x + c.y_scale * p.y + dy,
            on_curve: p.on_curve,
            last_of_contour: p.last_of_contour,
        })
        .collect()
}

/// `parsePostTable`: its fixed fields, and version 2's names or 2.5's offsets, as far as they're
/// read; the underline's thickness.
fn parse_post(t: &[u8]) -> Result<i16, String> {
    let b = Bytes(t);
    let v = version(&b, 0)?;
    let thickness = b.i16(10)?;
    b.u32(28)?;
    let mut p = 32;
    if v == 2.0 {
        let n = usize::from(b.u16(p)?);
        p += 2;
        let mut indices = Vec::with_capacity(n);
        for _ in 0..n {
            indices.push(b.u16(p)?);
            p += 2;
        }
        let mut at = p as i64;
        for i in indices {
            // Past the 258 standard names, each its own Pascal string (`parseChar`: signed).
            if i >= 258 {
                let len = i64::from(b.i8(usize::try_from(at).map_err(|_| OUT_OF_BOUNDS.to_owned())?)?);
                at += 1;
                if len > 0 {
                    b.u8(usize::try_from(at + len - 1).map_err(|_| OUT_OF_BOUNDS.to_owned())?)?;
                }
                at += len;
            }
        }
    } else if v == 2.5 {
        let n = usize::from(b.u16(p)?);
        if n > 0 {
            b.i8(p + 2 + n - 1)?;
            // `new GlyphNames(post)` reads `post.glyphNameIndex`, which 2.5 doesn't set.
            return Err("Cannot read properties of undefined (reading '0')".to_owned());
        }
    }
    Ok(thickness)
}

/// `parseCmapTable`: the last Unicode subtable listed (3/0, 3/1, 3/10, 0/0–6 but 5, or 1/0), in
/// format 0, 4, 12 or 13.
fn parse_cmap(t: &[u8]) -> Result<HashMap<u32, usize>, String> {
    let b = Bytes(t);
    if b.u16(0)? != 0 {
        return Err("cmap table version should be 0.".to_owned());
    }
    let n = usize::from(b.u16(2)?);
    let mut offset: i64 = -1;
    let (mut platform, mut encoding) = (0u16, 0u16);
    let mut format14 = false;
    for i in (0..n).rev() {
        platform = b.u16(4 + i * 8)?;
        encoding = b.u16(4 + i * 8 + 2)?;
        let unicode = (platform == 3 && [0, 1, 10].contains(&encoding))
            || (platform == 0 && [0, 1, 2, 3, 4, 6].contains(&encoding))
            || (platform == 1 && encoding == 0);
        if unicode {
            if offset > 0 {
                continue;
            }
            offset = i64::from(b.u32(4 + i * 8 + 4)?);
            if format14 {
                break;
            }
        } else if platform == 0 && encoding == 5 {
            let o = b.u32(4 + i * 8 + 4)? as usize;
            if b.u16(o)? != 14 {
                format14 = false;
            } else {
                format14 = true;
                if offset > 0 {
                    break;
                }
            }
        }
    }
    if offset == -1 {
        return Err("No valid cmap sub-tables found.".to_owned());
    }
    let o = offset as usize;
    let format = b.u16(o)?;
    let mut map = HashMap::new();
    match format {
        12 | 13 => {
            let groups = b.u32(o + 12)? as usize;
            for g in 0..groups {
                let p = o + 16 + g * 12;
                let (start, end, mut glyph) = (b.u32(p)?, b.u32(p + 4)?, u64::from(b.u32(p + 8)?));
                let mut c = start;
                while c <= end {
                    map.insert(c, usize::try_from(glyph).unwrap_or(usize::MAX));
                    if format == 12 {
                        glyph += 1;
                    }
                    if c == u32::MAX {
                        break;
                    }
                    c += 1;
                }
            }
        }
        4 => {
            let seg_count = usize::from(b.u16(o + 6)? >> 1);
            let ends = o + 14;
            let starts = o + 16 + seg_count * 2;
            let deltas = o + 16 + seg_count * 4;
            let ranges = o + 16 + seg_count * 6;
            // The last segment (0xFFFF) is left out, as opentype.js does.
            for i in 0..seg_count.saturating_sub(1) {
                let end = u32::from(b.u16(ends + i * 2)?);
                let start = u32::from(b.u16(starts + i * 2)?);
                let delta = i32::from(b.i16(deltas + i * 2)?);
                let range_offset = usize::from(b.u16(ranges + i * 2)?);
                let mut c = start;
                while c <= end {
                    let glyph = if range_offset != 0 {
                        let at = ranges + i * 2 + range_offset + (c - start) as usize * 2;
                        let g = i32::from(b.u16(at)?);
                        if g != 0 { (g + delta) & 0xFFFF } else { 0 }
                    } else {
                        (c as i32 + delta) & 0xFFFF
                    };
                    map.insert(c, glyph as usize);
                    c += 1;
                }
            }
        }
        0 => {
            // `parseByteList(length)`: a glyph per byte, by code; then the upper half by the
            // characters its Mac encoding gives them.
            let length = usize::from(b.u16(o + 2)?);
            let language = i64::from(b.u16(o + 4)?) - 1;
            let mut bytes = Vec::with_capacity(length);
            for i in 0..length {
                bytes.push(b.u8(o + 6 + i)?);
            }
            for (i, g) in bytes.iter().enumerate() {
                map.insert(i as u32, usize::from(*g));
            }
            match (platform, encoding) {
                (1, _) if !MAC_LANGUAGES.contains(&language) && encoding == 0 => {
                    for (i, ch) in MAC_ROMAN.chars().enumerate() {
                        // `indexMap[128 + i]`: undefined past the list (which `addGlyphNames` trips on).
                        map.insert(ch as u32, bytes.get(128 + i).map_or(usize::MAX, |g| usize::from(*g)));
                    }
                }
                (1, _) => return Err("Text 3D reads a format 0 cmap natively in Mac Roman only".to_owned()),
                _ => return Err("Cannot read properties of undefined (reading 'length')".to_owned()),
            }
        }
        _ => {
            return Err(format!(
                "Only format 0 (platformId 1, encodingId 0), 4, 12 and 14 cmap tables are supported (found format {format}, platformId {platform}, encodingId {encoding})."
            ));
        }
    }
    Ok(map)
}
