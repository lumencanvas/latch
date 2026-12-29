//! The faces text is set in: the system's fonts (found by fontdb), which face a font's family
//! list comes to, as Chrome on the machine resolves it, and a face loaded for shaping, measuring
//! and drawing (read-fonts, through harfrust).
//!
//! Chrome on macOS, measured (`native/defs/canvas-text.json`, Chrome 150 on macOS 12): `serif` is
//! Times, `sans-serif` Helvetica, `monospace` Menlo, `cursive` Apple Chancery, `fantasy` Papyrus,
//! `system-ui` the system font (SF), as is `BlinkMacSystemFont`, which Chrome reads as a family
//! named "system-ui". `ui-serif`, `ui-sans-serif`, `ui-monospace`, `-apple-system`,
//! `SFMono-Regular` and `"SF Mono"` are not names it knows; a list of nothing it knows is set in
//! Times. Faces named with a leading dot (the system's own) are reached only through `system-ui`
//! and fallback. Elsewhere the generic names are fontconfig's (Linux) or fontdb's defaults, and
//! the fallback a guess: nothing has measured them.
//!
//! A family's face is CSS font matching's: the style asked for first, then the nearest weight. A
//! face without an `OS/2` table (Courier) is bold when its `head` says so, as Core Text reads
//! it. A variable face is set at the weight asked (`wght`) and at the size (`opsz`), as Chrome
//! sets it. A bold asked of a family with no bold face is Skia's synthetic bold
//! ([`Chosen::embolden`]). Not ported: synthetic oblique (an italic asked of a family with none
//! is drawn upright) and `font-stretch` (a family's normal width faces are taken); nothing the
//! overlays set needs them.

use harfrust::Tag;
use harfrust::font::{Blob, Font as Face, Source, TableFunction};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::font::{Family, Font, Generic, Style};

/// The machine's fonts, and the faces loaded from them so far.
pub struct Fonts {
    db: fontdb::Database,
    platform: Platform,
    /// Faces as loaded from their files, at their default location.
    loaded: HashMap<fontdb::ID, Option<Face>>,
    /// The system's fonts are still to be looked for.
    unscanned: bool,
}

/// A face chosen for a font, set where the font puts it in its design space.
#[derive(Clone)]
pub(crate) struct Chosen {
    pub face: Face,
    /// The family's name as the system has it.
    pub family: String,
    /// Whether Chrome grows the face's ascent (see [`Platform::taller`]).
    pub taller: bool,
    /// Bold asked of a face that isn't (Skia's synthetic bold): each outline is thickened by this
    /// many pixels per em (`embolden * size` in all).
    pub embolden: Option<f32>,
}

/// Which of Core Text's fallback lists a face's family has (they differ by the face a character
/// is missing from).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Cascade {
    System,
    Mono,
    Serif,
    Sans,
}

/// How a platform's Chrome names its generic families and where a character the listed faces
/// don't have falls back to.
struct Platform {
    generics: HashMap<Generic, String>,
    /// The family of a list of nothing found.
    default: String,
    /// Families whose ascent Chrome grows by 15% of their height (Safari's metrics, on macOS).
    taller: &'static [&'static str],
    /// The fallback: families by cascade and by character.
    fallback: fn(Cascade, char) -> Vec<&'static str>,
    /// The cascade a family has.
    cascade: fn(&str) -> Cascade,
}

impl Platform {
    fn of(db: &fontdb::Database) -> Platform {
        if cfg!(target_os = "macos") {
            let generics = [
                (Generic::Serif, "Times"),
                (Generic::SansSerif, "Helvetica"),
                (Generic::Monospace, "Menlo"),
                (Generic::SystemUi, SYSTEM),
                (Generic::Cursive, "Apple Chancery"),
                (Generic::Fantasy, "Papyrus"),
            ];
            Platform {
                generics: generics.iter().map(|(g, n)| (*g, (*n).to_owned())).collect(),
                default: "Times".to_owned(),
                taller: &["Times", "Helvetica", "Courier"],
                fallback: mac_fallback,
                cascade: mac_cascade,
            }
        } else {
            let name = |f: fontdb::Family<'_>| db.family_name(&f).to_owned();
            let sans = name(fontdb::Family::SansSerif);
            let generics = [
                (Generic::Serif, name(fontdb::Family::Serif)),
                (Generic::SansSerif, sans.clone()),
                (Generic::Monospace, name(fontdb::Family::Monospace)),
                (Generic::SystemUi, sans),
                (Generic::Cursive, name(fontdb::Family::Cursive)),
                (Generic::Fantasy, name(fontdb::Family::Fantasy)),
            ];
            Platform {
                default: name(fontdb::Family::Serif),
                generics: generics.into_iter().collect(),
                taller: &[],
                fallback: |_, _| vec!["Noto Color Emoji", "Noto Sans", "DejaVu Sans"],
                cascade: |_| Cascade::Sans,
            }
        }
    }
}

/// The system font's family on macOS.
const SYSTEM: &str = ".SF NS";

/// Core Text's cascade for a family: measured for those the generics and the overlays' lists come
/// to; any other is taken to have the sans-serif one.
fn mac_cascade(family: &str) -> Cascade {
    match family {
        SYSTEM => Cascade::System,
        "Menlo" | "Courier" | "Monaco" => Cascade::Mono,
        "Times" | "Georgia" | "Times New Roman" => Cascade::Serif,
        _ => Cascade::Sans,
    }
}

/// Where Core Text sends a character a face doesn't have (`CTFontCreateForString`, which Chrome
/// asks), on macOS 12, by cascade and script: asked of Core Text directly
/// (`docs/agents/spikes/coretext-2026-12-16/fallback.c`). A symbol common to scripts goes to the cascade's
/// symbol faces; an emoji (one shown as an emoji by default) to the emoji face first.
fn mac_fallback(cascade: Cascade, c: char) -> Vec<&'static str> {
    use Cascade::*;
    use harfrust::Script;
    fn by<T>(cascade: Cascade, system: T, mono: T, serif: T, sans: T) -> T {
        match cascade {
            System => system,
            Mono => mono,
            Serif => serif,
            Sans => sans,
        }
    }
    let script = harfrust::unicode::script(c as u32);
    let first: &'static str = if is_emoji(c) {
        by(cascade, ".Apple Color Emoji UI", "Apple Color Emoji", "Apple Color Emoji", "Apple Color Emoji")
    } else if script == Script::ARABIC {
        by(cascade, ".SF Arabic", "Courier New", "Geeza Pro", "Geeza Pro")
    } else if script == Script::HEBREW {
        by(cascade, ".Arial Hebrew Desk Interface", "Courier New", "Lucida Grande", "Lucida Grande")
    } else if script == Script::DEVANAGARI {
        by(cascade, "Kohinoor Devanagari", "Kohinoor Devanagari", "ITF Devanagari", "Kohinoor Devanagari")
    } else if [Script::HAN, Script::HIRAGANA, Script::KATAKANA, Script::BOPOMOFO].contains(&script) {
        by(cascade, ".PingFang SC", "PingFang SC", "Songti SC", "PingFang SC")
    } else if script == Script::HANGUL {
        by(cascade, ".Apple SD Gothic NeoI", "Apple SD Gothic Neo", "AppleMyungjo", "Apple SD Gothic Neo")
    } else if script == Script::THAI {
        by(cascade, "Thonburi", "Ayuthaya", "Thonburi", "Thonburi")
    } else if script == Script::GEORGIAN {
        by(cascade, "Helvetica Neue", "Menlo", "Helvetica", "Helvetica")
    } else {
        by(cascade, SYSTEM, "Menlo", "Songti SC", "PingFang SC")
    };
    let symbols: &[&'static str] = by(cascade, &[], &[], &["Symbol", "Lucida Grande"], &["Lucida Grande"]);
    let mut out = vec![first];
    out.extend(symbols);
    out.extend(["Apple Symbols", "Apple Color Emoji", "Arial Unicode MS", "Lucida Grande"]);
    out
}

/// Whether `c` is shown as an emoji by default (Unicode's `Emoji_Presentation`, the pictographic
/// planes whole).
fn is_emoji(c: char) -> bool {
    const BMP: &[(u32, u32)] = &[
        (0x231A, 0x231B),
        (0x23E9, 0x23EC),
        (0x23F0, 0x23F0),
        (0x23F3, 0x23F3),
        (0x25FD, 0x25FE),
        (0x2614, 0x2615),
        (0x2648, 0x2653),
        (0x267F, 0x267F),
        (0x2693, 0x2693),
        (0x26A1, 0x26A1),
        (0x26AA, 0x26AB),
        (0x26BD, 0x26BE),
        (0x26C4, 0x26C5),
        (0x26CE, 0x26CE),
        (0x26D4, 0x26D4),
        (0x26EA, 0x26EA),
        (0x26F2, 0x26F3),
        (0x26F5, 0x26F5),
        (0x26FA, 0x26FA),
        (0x26FD, 0x26FD),
        (0x2705, 0x2705),
        (0x270A, 0x270B),
        (0x2728, 0x2728),
        (0x274C, 0x274C),
        (0x274E, 0x274E),
        (0x2753, 0x2755),
        (0x2757, 0x2757),
        (0x2795, 0x2797),
        (0x27B0, 0x27B0),
        (0x27BF, 0x27BF),
        (0x2B1B, 0x2B1C),
        (0x2B50, 0x2B50),
        (0x2B55, 0x2B55),
    ];
    let u = c as u32;
    (0x1F000..=0x1FAFF).contains(&u) || BMP.iter().any(|&(a, b)| (a..=b).contains(&u))
}

impl Fonts {
    /// The system's fonts, looked for when text is first set (it takes a while: a host keeps one).
    pub fn system() -> Fonts {
        Fonts { unscanned: true, ..Fonts::none() }
    }

    /// No fonts: text measures nothing and draws nothing.
    pub fn none() -> Fonts {
        Fonts::from_db(fontdb::Database::new())
    }

    fn from_db(db: fontdb::Database) -> Fonts {
        let platform = Platform::of(&db);
        Fonts { db, platform, loaded: HashMap::new(), unscanned: false }
    }

    /// The faces `font`'s families come to, in order, each set at the font's weight and size; the
    /// default family's when none is found. Empty without fonts.
    pub(crate) fn faces(&mut self, font: &Font) -> Vec<Chosen> {
        if self.unscanned {
            let mut db = fontdb::Database::new();
            db.load_system_fonts();
            *self = Fonts::from_db(db);
        }
        let mut out = Vec::new();
        for family in &font.families {
            let name = match family {
                Family::Named(n) if n.starts_with('.') => continue,
                Family::Named(n) if n.eq_ignore_ascii_case("system-ui") => self.generic(Generic::SystemUi),
                Family::Named(n) => Some(n.clone()),
                Family::Generic(g) => self.generic(*g),
            };
            if let Some(c) = name.and_then(|n| self.choose(&n, font)) {
                out.push(c);
            }
        }
        if out.is_empty() {
            let default = self.platform.default.clone();
            out.extend(self.choose(&default, font));
        }
        out
    }

    fn generic(&self, g: Generic) -> Option<String> {
        self.platform.generics.get(&g).cloned()
    }

    /// The faces to try, in order, for character `c` when `primary` (the font's first face)
    /// and the rest of its list don't have it.
    pub(crate) fn fallback(&mut self, font: &Font, primary: &str, c: char) -> Vec<Chosen> {
        let names = (self.platform.fallback)((self.platform.cascade)(primary), c);
        names.into_iter().filter_map(|n| self.choose(n, font)).collect()
    }

    /// The face of family `name` (any of its names, any case) that CSS font matching picks for
    /// `font`, set at its weight and size.
    fn choose(&mut self, name: &str, font: &Font) -> Option<Chosen> {
        let family = self
            .db
            .faces()
            .find_map(|f| f.families.iter().map(|(n, _)| n).find(|n| n.eq_ignore_ascii_case(name)).cloned())?;
        let ids: Vec<fontdb::ID> =
            self.db.faces().filter(|f| f.families.iter().any(|(n, _)| *n == family)).map(|f| f.id).collect();
        // The family's normal width faces (any, for a family with none): no node sets a stretch.
        let normal = |s: fontdb::Stretch| s == fontdb::Stretch::Normal;
        let any_normal = ids.iter().any(|id| self.db.face(*id).is_some_and(|f| normal(f.stretch)));
        let ids: Vec<fontdb::ID> =
            ids.into_iter().filter(|id| !any_normal || self.db.face(*id).is_some_and(|f| normal(f.stretch))).collect();
        let faces: Vec<(fontdb::ID, fontdb::Style, f32)> = ids
            .into_iter()
            .filter_map(|id| {
                let style = self.db.face(id)?.style;
                Some((id, style, self.weight(id)?))
            })
            .collect();
        let (id, weight) = matching(&faces, font)?;
        let base = self.load(id)?;
        let axes: Vec<Tag> = base.axes().iter().map(|a| a.tag()).collect();
        let mut at = Vec::new();
        let variable = axes.contains(&Tag::new(b"wght"));
        if variable {
            at.push((Tag::new(b"wght"), font.weight));
        }
        if axes.contains(&Tag::new(b"opsz")) {
            at.push((Tag::new(b"opsz"), font.size as f32));
        }
        let face = if at.is_empty() { base } else { base.instance_builder().variations(at).build() };
        let taller = self.platform.taller.contains(&family.as_str());
        let embolden = (font.weight >= 600.0 && weight < 600.0 && !variable).then(|| fake_bold(font.size as f32));
        Some(Chosen { face, family, taller, embolden })
    }

    /// A face's weight as Core Text reads it: `OS/2`'s, or `head`'s bold bit without one.
    fn weight(&mut self, id: fontdb::ID) -> Option<f32> {
        let face = self.load(id)?;
        let tables = face.tables();
        Some(match (tables.os2_data(), tables.head_data()) {
            (Some(os2), _) if os2.len() >= 6 => match u16::from_be_bytes([os2[4], os2[5]]) {
                0 => 400.0,
                w => f32::from(w),
            },
            (_, Some(head)) if head.len() >= 46 && head[45] & 1 == 1 => 700.0,
            _ => 400.0,
        })
    }

    fn load(&mut self, id: fontdb::ID) -> Option<Face> {
        if let Some(f) = self.loaded.get(&id) {
            return f.clone();
        }
        let face = self.db.face(id).and_then(|info| match &info.source {
            fontdb::Source::File(path) | fontdb::Source::SharedFile(path, _) => from_file(path, info.index),
            fontdb::Source::Binary(data) => Face::new(Blob::from(data.clone()), info.index),
        });
        self.loaded.insert(id, face.clone());
        face
    }
}

/// CSS font matching (CSS Fonts 4, 5.2) over a family's faces: the style first (italic, then
/// oblique, then upright for an italic asked; upright, then oblique, then italic otherwise), then
/// the weight. The face and its weight.
fn matching<Id: Copy>(faces: &[(Id, fontdb::Style, f32)], font: &Font) -> Option<(Id, f32)> {
    use fontdb::Style as S;
    let order: [S; 3] = match font.style {
        Style::Normal => [S::Normal, S::Oblique, S::Italic],
        Style::Italic => [S::Italic, S::Oblique, S::Normal],
        Style::Oblique(_) => [S::Oblique, S::Italic, S::Normal],
    };
    let styled: Vec<(Id, f32)> = order
        .iter()
        .map(|s| faces.iter().filter(|f| f.1 == *s).map(|f| (f.0, f.2)).collect::<Vec<_>>())
        .find(|v| !v.is_empty())?;
    let w = font.weight;
    let nearest_above = |from: f32, to: f32| {
        styled.iter().filter(|f| f.1 > from && f.1 <= to).min_by(|a, b| a.1.total_cmp(&b.1)).copied()
    };
    let nearest_below = |to: f32| styled.iter().filter(|f| f.1 < to).max_by(|a, b| a.1.total_cmp(&b.1)).copied();
    if let Some(exact) = styled.iter().find(|f| f.1 == w) {
        return Some(*exact);
    }
    if (400.0..=500.0).contains(&w) {
        nearest_above(w, 500.0).or_else(|| nearest_below(w)).or_else(|| nearest_above(500.0, f32::MAX))
    } else if w < 400.0 {
        nearest_below(w).or_else(|| nearest_above(w, f32::MAX))
    } else {
        nearest_above(w, f32::MAX).or_else(|| nearest_below(w))
    }
}

/// How much Skia thickens a synthetic bold glyph at `size`, per pixel of size: 1/24 at 9 pixels
/// and below, 1/32 at 36 and above, and in between, linearly.
fn fake_bold(size: f32) -> f32 {
    let (k0, k1, v0, v1) = (9.0, 36.0, 1.0 / 24.0, 1.0 / 32.0);
    if size <= k0 {
        v0
    } else if size >= k1 {
        v1
    } else {
        v0 + (v1 - v0) * (size - k0) / (k1 - k0)
    }
}

/// A face of a font file, its tables read from the file as they're first asked for (system font
/// files are large: Apple Color Emoji is 180 MB, and a face needs a few of its tables).
fn from_file(path: &Path, index: u32) -> Option<Face> {
    let tables = Arc::new(table_directory(path, index).ok()?);
    let path: PathBuf = path.to_owned();
    let read = move |tag: Tag| -> Option<Blob> {
        let &(offset, len) = tables.get(&tag)?;
        let mut file = std::fs::File::open(&path).ok()?;
        file.seek(SeekFrom::Start(u64::from(offset))).ok()?;
        let mut data = vec![0; len as usize];
        file.read_exact(&mut data).ok()?;
        Some(Blob::from(data))
    };
    let read: Arc<dyn Fn(Tag) -> Option<Blob> + Send + Sync> = Arc::new(read);
    Face::new(Source::from(TableFunction::new(read)), 0)
}

/// Where each of face `index`'s tables is in a font file (a collection's or a single face's).
fn table_directory(path: &Path, index: u32) -> std::io::Result<HashMap<Tag, (u32, u32)>> {
    let mut file = std::fs::File::open(path)?;
    let mut u32_at = |at: u64| -> std::io::Result<u32> {
        let mut word = [0u8; 4];
        file.seek(SeekFrom::Start(at))?;
        file.read_exact(&mut word)?;
        Ok(u32::from_be_bytes(word))
    };
    let start = if u32_at(0)? == u32::from_be_bytes(*b"ttcf") { u32_at(12 + 4 * u64::from(index))? } else { 0 };
    let mut head = [0u8; 12];
    file.seek(SeekFrom::Start(u64::from(start)))?;
    file.read_exact(&mut head)?;
    let count = u16::from_be_bytes([head[4], head[5]]);
    let mut records = vec![0u8; 16 * usize::from(count)];
    file.read_exact(&mut records)?;
    Ok(records
        .chunks_exact(16)
        .map(|r| {
            let be = |i: usize| u32::from_be_bytes([r[i], r[i + 1], r[i + 2], r[i + 3]]);
            (Tag::new(&[r[0], r[1], r[2], r[3]]), (be(8), be(12)))
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synthetic_bold_thickens_as_skia_does() {
        assert_eq!(fake_bold(36.0), 1.0 / 32.0);
        assert_eq!(fake_bold(100.0), 1.0 / 32.0);
        assert_eq!(fake_bold(4.0), 1.0 / 24.0);
        assert!((fake_bold(22.5) - (1.0 / 24.0 + 1.0 / 32.0) / 2.0).abs() < 1e-7);
    }

    #[test]
    fn faces_match_as_css_says() {
        use fontdb::Style::{Italic, Normal, Oblique};
        let family =
            [(0, Normal, 300.0), (1, Normal, 400.0), (2, Normal, 600.0), (3, Normal, 900.0), (4, Italic, 400.0)];
        let pick =
            |weight: f32, style: Style| matching(&family, &Font { weight, style, ..Font::default() }).map(|f| f.0);
        assert_eq!(pick(400.0, Style::Normal), Some(1));
        // 400 to 500: up to 500 first, then down, then up past 500.
        assert_eq!(pick(450.0, Style::Normal), Some(1));
        assert_eq!(pick(500.0, Style::Normal), Some(1));
        // Above 500: up first; below 400: down first.
        assert_eq!(pick(700.0, Style::Normal), Some(3));
        assert_eq!(pick(950.0, Style::Normal), Some(3));
        assert_eq!(pick(350.0, Style::Normal), Some(0));
        assert_eq!(pick(200.0, Style::Normal), Some(0));
        // Style before weight; an oblique takes an italic when there's no oblique.
        assert_eq!(pick(900.0, Style::Italic), Some(4));
        assert_eq!(pick(400.0, Style::Oblique(None)), Some(4));
        let upright = [(0, Normal, 400.0), (1, Oblique, 700.0)];
        assert_eq!(matching(&upright, &Font { style: Style::Italic, ..Font::default() }).map(|f| f.0), Some(1));
        let only_bold = [(0, Normal, 700.0)];
        assert_eq!(matching(&only_bold, &Font::default()).map(|f| f.0), Some(0));
        assert_eq!(matching::<u8>(&[], &Font::default()), None);
    }
}
