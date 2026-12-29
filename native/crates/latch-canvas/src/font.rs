//! The `font` shorthand as Chrome's 2D canvas reads it: what it takes (a string it doesn't leaves
//! the font as it was, so [`Font::parse`] says `None`) and what `ctx.font` reads back
//! ([`Font::to_css`]). Recorded in Chrome (`native/defs/canvas-text.json`'s `fonts`, from
//! `tests/chrome/canvasTextCases.ts`) and checked by `tests/text.rs`.
//!
//! `[style || small-caps || weight || stretch]? size [/ line-height]? family, …`, or a system
//! font keyword. Sizes are lengths, percentages and keywords; what's relative is resolved against
//! the canvas's default font (10px), `rem` against 16px, and a size is capped at 10000px. The
//! nodes only ever write `[bold ]<number>px <family list>`.
//!
//! Not ported (Chrome takes them, native leaves the font as it was): maths (`calc()` and the
//! like), and the units that need a font or a viewport (`ex`, `ch`, `ic`, `cap`, `lh`, `rlh`,
//! `vw` and their kin).

use cssparser::{ParseError, Parser, Token};

/// `font-style`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Style {
    Normal,
    Italic,
    /// `oblique`, and its angle in degrees when one was given.
    Oblique(Option<f32>),
}

/// A family the CSS names generically.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Generic {
    Serif,
    SansSerif,
    Cursive,
    Fantasy,
    Monospace,
    SystemUi,
    Math,
    Emoji,
    Fangsong,
    UiSerif,
    UiSansSerif,
    UiMonospace,
    UiRounded,
}

const GENERICS: [(&str, Generic); 13] = [
    ("serif", Generic::Serif),
    ("sans-serif", Generic::SansSerif),
    ("cursive", Generic::Cursive),
    ("fantasy", Generic::Fantasy),
    ("monospace", Generic::Monospace),
    ("system-ui", Generic::SystemUi),
    ("math", Generic::Math),
    ("emoji", Generic::Emoji),
    ("fangsong", Generic::Fangsong),
    ("ui-serif", Generic::UiSerif),
    ("ui-sans-serif", Generic::UiSansSerif),
    ("ui-monospace", Generic::UiMonospace),
    ("ui-rounded", Generic::UiRounded),
];

/// A family in a font's list.
#[derive(Debug, Clone, PartialEq)]
pub enum Family {
    Named(String),
    Generic(Generic),
}

/// A font as the canvas keeps one.
#[derive(Debug, Clone, PartialEq)]
pub struct Font {
    pub style: Style,
    pub small_caps: bool,
    /// 1 to 1000; 400 is normal, 700 bold.
    pub weight: f32,
    /// In pixels.
    pub size: f64,
    pub families: Vec<Family>,
}

impl Default for Font {
    /// `10px sans-serif`.
    fn default() -> Font {
        Font {
            style: Style::Normal,
            small_caps: false,
            weight: 400.0,
            size: 10.0,
            families: vec![Family::Generic(Generic::SansSerif)],
        }
    }
}

/// What the default font's size is to the relative sizes, and the root's to `rem`.
const PARENT: f64 = 10.0;
const ROOT: f64 = 16.0;
const LARGEST: f64 = 10000.0;

type Fail = ParseError<()>;

fn bad() -> Fail {
    ParseError::custom(())
}

impl Font {
    /// The font `s` sets, as a canvas reads it; `None` when the canvas wouldn't take it.
    pub fn parse(s: &str) -> Option<Font> {
        Parser::new(s).parse_entirely(font).ok()
    }

    /// `ctx.font` as Chrome reads it back: style, weight and small caps when set, the size in
    /// pixels to six significant digits, the families.
    pub fn to_css(&self) -> String {
        let mut out = String::new();
        if matches!(self.style, Style::Italic | Style::Oblique(None)) {
            out.push_str("italic ");
        }
        if self.weight == 700.0 {
            out.push_str("bold ");
        } else if self.weight != 400.0 {
            out.push_str(&format!("{} ", six_digits(f64::from(self.weight))));
        }
        if self.small_caps {
            out.push_str("small-caps ");
        }
        out.push_str(&six_digits(self.size));
        out.push_str("px ");
        let families: Vec<String> = self.families.iter().map(family_css).collect();
        out.push_str(&families.join(", "));
        out
    }
}

fn font(p: &mut Parser<'_>) -> Result<Font, Fail> {
    if let Ok(f) = p.try_parse(system_font) {
        return Ok(f);
    }
    let mut f = Font { families: Vec::new(), ..Font::default() };
    let (mut style, mut variant, mut weight, mut stretch) = (false, false, false, false);
    for _ in 0..4 {
        let state = p.state();
        let Ok(token) = p.next() else { break };
        let token = token.clone();
        let took = match &token {
            Token::Ident(id) if id.eq_ignore_ascii_case("normal") => true,
            Token::Ident(id) if !style && (id.eq_ignore_ascii_case("italic") || id.eq_ignore_ascii_case("oblique")) => {
                f.style = if id.eq_ignore_ascii_case("italic") {
                    Style::Italic
                } else {
                    Style::Oblique(p.try_parse(angle).ok())
                };
                style = true;
                true
            }
            Token::Ident(id) if !variant && id.eq_ignore_ascii_case("small-caps") => {
                (f.small_caps, variant) = (true, true);
                true
            }
            Token::Ident(id) if !weight && weight_keyword(id).is_some() => {
                (f.weight, weight) = (weight_keyword(id).unwrap_or(400.0), true);
                true
            }
            Token::Number { value, .. } if !weight && (1.0..=1000.0).contains(value) => {
                (f.weight, weight) = (*value, true);
                true
            }
            Token::Ident(id) if !stretch && STRETCHES.iter().any(|s| id.eq_ignore_ascii_case(s)) => {
                stretch = true;
                true
            }
            _ => false,
        };
        if !took {
            p.reset(&state);
            break;
        }
    }
    f.size = size(p)?.min(LARGEST);
    if p.try_parse(|p| p.expect_delim('/')).is_ok() {
        line_height(p)?;
    }
    f.families = p.parse_comma_separated(family)?;
    Ok(f)
}

const STRETCHES: [&str; 8] = [
    "ultra-condensed",
    "extra-condensed",
    "condensed",
    "semi-condensed",
    "semi-expanded",
    "expanded",
    "extra-expanded",
    "ultra-expanded",
];

/// `bold`, and `bolder` and `lighter` from the default's normal.
fn weight_keyword(id: &str) -> Option<f32> {
    match id.to_ascii_lowercase().as_str() {
        "bold" | "bolder" => Some(700.0),
        "lighter" => Some(100.0),
        _ => None,
    }
}

/// An oblique's angle, in degrees, within ±90.
fn angle(p: &mut Parser<'_>) -> Result<f32, Fail> {
    let Token::Dimension { value, unit, .. } = p.next()? else { return Err(bad()) };
    let deg = match unit.to_ascii_lowercase().as_str() {
        "deg" => *value,
        "grad" => value * 0.9,
        "rad" => value.to_degrees(),
        "turn" => value * 360.0,
        _ => return Err(bad()),
    };
    if (-90.0..=90.0).contains(&deg) { Ok(deg) } else { Err(bad()) }
}

/// The size in pixels: a length, a percentage of the default, or a keyword.
fn size(p: &mut Parser<'_>) -> Result<f64, Fail> {
    let px = match p.next()?.clone() {
        Token::Dimension { value, unit, .. } => length(f64::from(value), &unit).ok_or_else(bad)?,
        Token::Percentage { unit_value, .. } => f64::from(unit_value) * PARENT,
        Token::Number { value: 0.0, .. } => 0.0,
        Token::Ident(id) => match id.to_ascii_lowercase().as_str() {
            "xx-small" => 9.0,
            "x-small" => 10.0,
            "small" => 13.0,
            "medium" => 16.0,
            "large" => 18.0,
            "x-large" => 24.0,
            "xx-large" => 32.0,
            "xxx-large" => 48.0,
            "larger" => PARENT * 1.2,
            "smaller" => PARENT / 1.2,
            "math" => PARENT,
            _ => return Err(bad()),
        },
        _ => return Err(bad()),
    };
    if px >= 0.0 { Ok(px) } else { Err(bad()) }
}

/// A length in pixels, for the units that need neither a font nor a viewport.
fn length(v: f64, unit: &str) -> Option<f64> {
    Some(match unit.to_ascii_lowercase().as_str() {
        "px" => v,
        "pt" => v * 4.0 / 3.0,
        "pc" => v * 16.0,
        "in" => v * 96.0,
        "cm" => v * 96.0 / 2.54,
        "mm" => v * 96.0 / 25.4,
        "q" => v * 96.0 / 101.6,
        "em" => v * PARENT,
        "rem" => v * ROOT,
        _ => return None,
    })
}

/// A line height, which a canvas reads and doesn't use.
fn line_height(p: &mut Parser<'_>) -> Result<(), Fail> {
    let ok = match p.next()? {
        Token::Number { value, .. } | Token::Percentage { unit_value: value, .. } => *value >= 0.0,
        Token::Dimension { value, unit, .. } => length(f64::from(*value), unit).is_some_and(|v| v >= 0.0),
        Token::Ident(id) => id.eq_ignore_ascii_case("normal"),
        _ => false,
    };
    if ok { Ok(()) } else { Err(bad()) }
}

/// One family: a string, or identifiers (a generic name when it's one alone).
fn family(p: &mut Parser<'_>) -> Result<Family, Fail> {
    if let Ok(s) = p.try_parse(|p| p.expect_string().map(|s| s.to_string())) {
        return Ok(Family::Named(s));
    }
    let mut words = vec![p.expect_ident()?.to_string()];
    while let Ok(w) = p.try_parse(|p| p.expect_ident().map(|s| s.to_string())) {
        words.push(w);
    }
    if let [one] = words.as_slice() {
        let lower = one.to_ascii_lowercase();
        if let Some((_, g)) = GENERICS.iter().find(|(name, _)| *name == lower) {
            return Ok(Family::Generic(*g));
        }
        if ["inherit", "initial", "unset", "revert", "revert-layer", "default"].contains(&lower.as_str()) {
            return Err(bad());
        }
        if lower == "blinkmacsystemfont" {
            return Ok(Family::Named("system-ui".to_owned()));
        }
    }
    Ok(Family::Named(words.join(" ")))
}

/// The system font keywords: 16px Arial in Chrome on macOS, measured.
fn system_font(p: &mut Parser<'_>) -> Result<Font, Fail> {
    let id = p.expect_ident()?;
    let known = ["caption", "icon", "menu", "message-box", "small-caption", "status-bar"];
    if !known.iter().any(|k| id.eq_ignore_ascii_case(k)) {
        return Err(bad());
    }
    Ok(Font { size: 16.0, families: vec![Family::Named("Arial".to_owned())], ..Font::default() })
}

fn family_css(f: &Family) -> String {
    match f {
        Family::Generic(g) => GENERICS.iter().find(|(_, x)| x == g).map_or("", |(n, _)| n).to_owned(),
        Family::Named(name) => {
            let lower = name.to_ascii_lowercase();
            let keyword = GENERICS.iter().any(|(n, _)| *n == lower)
                || ["inherit", "initial", "unset", "revert", "revert-layer", "default"].contains(&lower.as_str());
            if is_identifier(name) && !keyword {
                name.clone()
            } else {
                let mut s = String::from("\"");
                for c in name.chars() {
                    if c == '"' || c == '\\' {
                        s.push('\\');
                    }
                    s.push(c);
                }
                s.push('"');
                s
            }
        }
    }
}

/// Whether `s` is one CSS identifier as written (no escapes needed).
fn is_identifier(s: &str) -> bool {
    let body = s.strip_prefix('-').unwrap_or(s);
    let start = |c: char| c.is_ascii_alphabetic() || c == '_' || !c.is_ascii();
    let rest = |c: char| start(c) || c.is_ascii_digit() || c == '-';
    match body.chars().next() {
        Some('-') => body.chars().all(rest),
        Some(c) if start(c) => body.chars().all(rest),
        _ => false,
    }
}

/// A number as Blink writes a CSS value: six significant digits, trailing zeros dropped, and an
/// exponent below 10⁻⁶ or from 10⁶ (written with its zeros: `1.00000e-7`).
fn six_digits(v: f64) -> String {
    if v == 0.0 {
        return "0".to_owned();
    }
    let e = format!("{v:.5e}");
    let exp: i32 = e.split_once('e').and_then(|(_, x)| x.parse().ok()).unwrap_or(0);
    if !(-6..6).contains(&exp) {
        let (m, x) = e.split_once('e').unwrap_or((&e, "0"));
        return if exp < 0 { format!("{m}e{x}") } else { format!("{m}e+{x}") };
    }
    let fixed = format!("{v:.*}", (5 - exp).max(0) as usize);
    if fixed.contains('.') { fixed.trim_end_matches('0').trim_end_matches('.').to_owned() } else { fixed }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_as_blink_writes_them() {
        for (v, s) in [
            (0.3, "0.3"),
            (1e-7, "1.00000e-7"),
            (37.795_275_590_551_18, "37.7953"),
            (10000.0, "10000"),
            (8.333_333_333, "8.33333"),
        ] {
            assert_eq!(six_digits(v), s);
        }
    }
}
