//! A CSS colour as Chrome's 2D canvas reads one, for `fillStyle`, `strokeStyle` and `shadowColor`.
//! A string the canvas doesn't take leaves the colour as it was, so [`parse`] says `None`.
//!
//! What Chrome takes, and what it draws, is recorded in Chrome (`native/defs/canvas-colors.json`,
//! from `tests/chrome/canvasColorCases.ts`) and checked by `tests/chrome.rs`:
//! - hex (3, 4, 6 or 8 digits), the named colours, the system colours, `transparent`, and
//!   `currentcolor` (black: the overlays' canvases are never in a page);
//! - `rgb()`/`rgba()` and `hsl()`/`hsla()` with commas (all numbers or all percentages, no `none`)
//!   or spaces and a slash; `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()` with
//!   spaces only;
//! - comments anywhere, and a function left open at the end of the string, as CSS reads them.
//!
//! Not ported: maths in a colour (`calc()` and the like), `color-mix()` and relative colours
//! (`rgb(from …)`). Chrome takes them; native leaves the colour as it was. The overlays' colours
//! come from colour controls, which write hex.
//!
//! How Chrome keeps a colour decides its pixels. `rgb()`'s number channels and every alpha of the
//! sRGB functions are 8-bit from the start (`rgba(0,0,0,0.7)` is alpha 179, rounded in f32);
//! percentages, `hsl()`, `hwb()` and the wide spaces stay fractional until drawn. Chrome on this Mac
//! draws those through half floats truncated (0.81 draws 206 where it reads back 207); native rounds
//! to the nearest, and the table allows those a difference of 1.

use crate::named;
use crate::space::{self, Space};
use cssparser::{BasicParseErrorKind, ParseError, Parser, Token};

/// A colour as a canvas keeps it: sRGB, not premultiplied, each channel 0 to 1.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgba {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

impl Rgba {
    /// The default `fillStyle` and `strokeStyle`.
    pub const BLACK: Rgba = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 };
    /// The default `shadowColor`.
    pub const TRANSPARENT: Rgba = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 };

    fn bytes([r, g, b, a]: [u8; 4]) -> Rgba {
        let f = |c: u8| f32::from(c) / 255.0;
        Rgba { r: f(r), g: f(g), b: f(b), a: f(a) }
    }

    /// Channels from a conversion: clipped to sRGB, channel by channel.
    fn clipped([r, g, b]: [f64; 3], a: f32) -> Rgba {
        let clip = |c: f64| if c.is_nan() { 0.0 } else { c.clamp(0.0, 1.0) as f32 };
        Rgba { r: clip(r), g: clip(g), b: clip(b), a }
    }

    /// As tiny-skia takes a colour.
    pub fn to_skia(self) -> tiny_skia::Color {
        tiny_skia::Color::from_rgba(self.r, self.g, self.b, self.a).expect("channels are clipped to 0..1")
    }
}

/// The colour `s` names, as a canvas reads it; `None` when the canvas wouldn't take it.
pub fn parse(s: &str) -> Option<Rgba> {
    let mut p = Parser::new(s);
    p.parse_entirely(color).ok()
}

type Fail = ParseError<()>;

fn bad() -> Fail {
    ParseError::custom(())
}

fn color(p: &mut Parser<'_>) -> Result<Rgba, Fail> {
    match p.next()?.clone() {
        Token::Hash(h) | Token::IDHash(h) => hex(&h).ok_or_else(bad),
        Token::Ident(name) => named::keyword(&name.to_ascii_lowercase()).map(Rgba::bytes).ok_or_else(bad),
        Token::Function(name) => {
            let name = name.to_ascii_lowercase();
            p.parse_nested_block(|p| {
                let args = args(p)?;
                function(&name, &args).ok_or_else(bad)
            })
        }
        _ => Err(bad()),
    }
}

fn hex(h: &str) -> Option<Rgba> {
    let d: Vec<u8> = h.chars().map(|c| c.to_digit(16).map(|d| d as u8)).collect::<Option<_>>()?;
    let pair = |i: usize| d[i] * 16 + d[i + 1];
    Some(Rgba::bytes(match d.len() {
        3 => [d[0] * 17, d[1] * 17, d[2] * 17, 255],
        4 => [d[0] * 17, d[1] * 17, d[2] * 17, d[3] * 17],
        6 => [pair(0), pair(2), pair(4), 255],
        8 => [pair(0), pair(2), pair(4), pair(6)],
        _ => return None,
    }))
}

/// One thing between a colour function's parentheses (whitespace and comments dropped).
#[derive(Debug, Clone, PartialEq)]
enum Arg {
    Num(f64),
    /// A percentage, as a fraction (`50%` is 0.5).
    Pct(f64),
    /// A number with a unit, the unit lowercased.
    Dim(f64, String),
    /// `none`: a missing component (0), in the space-separated syntax only.
    None,
    /// Another identifier, lowercased (`color()`'s space).
    Ident(String),
    Comma,
    Slash,
}

/// A function's arguments, or an error at anything a colour can't hold (a nested function: maths).
fn args(p: &mut Parser<'_>) -> Result<Vec<Arg>, Fail> {
    let mut out = Vec::new();
    loop {
        let t = match p.next() {
            Ok(t) => t.clone(),
            Err(e) if e.kind == BasicParseErrorKind::EndOfInput => return Ok(out),
            Err(e) => return Err(e.into()),
        };
        out.push(match t {
            Token::Number { value, .. } => Arg::Num(f64::from(value)),
            Token::Percentage { unit_value, .. } => Arg::Pct(f64::from(unit_value)),
            Token::Dimension { value, unit, .. } => Arg::Dim(f64::from(value), unit.to_ascii_lowercase()),
            Token::Ident(s) if s.eq_ignore_ascii_case("none") => Arg::None,
            Token::Ident(s) => Arg::Ident(s.to_ascii_lowercase()),
            Token::Comma => Arg::Comma,
            Token::Delim('/') => Arg::Slash,
            _ => return Err(bad()),
        });
    }
}

/// A function's components: three, and the alpha if one was given.
struct Parts<'a> {
    /// Written with commas, the legacy syntax.
    commas: bool,
    c: [&'a Arg; 3],
    alpha: Option<&'a Arg>,
}

/// Splits arguments into components: separated by commas throughout (3 or 4 of them, never
/// `none`), or by spaces with the alpha after a slash.
fn parts(args: &[Arg]) -> Option<Parts<'_>> {
    if args.contains(&Arg::Comma) {
        let v: Vec<&Arg> = args.split(|a| *a == Arg::Comma).map(lone_value).collect::<Option<_>>()?;
        return match v[..] {
            [a, b, c] => Some(Parts { commas: true, c: [a, b, c], alpha: None }),
            [a, b, c, d] => Some(Parts { commas: true, c: [a, b, c], alpha: Some(d) }),
            _ => None,
        };
    }
    let plain = |a: &&Arg| !matches!(a, Arg::Slash | Arg::Ident(_));
    match args {
        [a, b, c] if [a, b, c].iter().all(plain) => Some(Parts { commas: false, c: [a, b, c], alpha: None }),
        [a, b, c, Arg::Slash, d] if [a, b, c, d].iter().all(plain) => {
            Some(Parts { commas: false, c: [a, b, c], alpha: Some(d) })
        }
        _ => None,
    }
}

/// A comma-separated group that is one value (not `none`, a slash or a word).
fn lone_value(group: &[Arg]) -> Option<&Arg> {
    match group {
        [a] if !matches!(a, Arg::None | Arg::Slash | Arg::Ident(_)) => Some(a),
        _ => None,
    }
}

fn function(name: &str, args: &[Arg]) -> Option<Rgba> {
    if name == "color" {
        let (Arg::Ident(space), rest) = args.split_first()? else { return None };
        let space = Space::named(space)?;
        let p = parts(rest).filter(|p| !p.commas)?;
        let c = p.c.map(|a| number_or_pct(a, 1.0));
        return Some(Rgba::clipped(space.to_srgb([c[0]?, c[1]?, c[2]?]), alpha(p.alpha)?));
    }
    let p = parts(args)?;
    let [x, y, z] = p.c;
    match name {
        "rgb" | "rgba" => {
            // With commas, all numbers or all percentages.
            if p.commas
                && !(p.c.iter().all(|a| matches!(a, Arg::Num(_))) || p.c.iter().all(|a| matches!(a, Arg::Pct(_))))
            {
                return None;
            }
            let ch = |a: &Arg| match a {
                Arg::Num(v) => Some(round_half_up(v.clamp(0.0, 255.0)) / 255.0),
                Arg::Pct(u) => Some(u.clamp(0.0, 1.0)),
                Arg::None => Some(0.0),
                _ => None,
            };
            Some(Rgba::clipped([ch(x)?, ch(y)?, ch(z)?], byte_alpha(p.alpha)?))
        }
        "hsl" | "hsla" => {
            // With commas, saturation and lightness are percentages.
            if p.commas && !(matches!(y, Arg::Pct(_)) && matches!(z, Arg::Pct(_))) {
                return None;
            }
            let (s, l) = (fraction(y)?.clamp(0.0, 1.0), fraction(z)?.clamp(0.0, 1.0));
            Some(Rgba::clipped(space::hsl_to_srgb(hue(x)?, s, l), byte_alpha(p.alpha)?))
        }
        _ if p.commas => None,
        "hwb" => {
            let (w, b) = (fraction(y)?.clamp(0.0, 1.0), fraction(z)?.clamp(0.0, 1.0));
            Some(Rgba::clipped(space::hwb_to_srgb(hue(x)?, w, b), byte_alpha(p.alpha)?))
        }
        "lab" | "lch" => {
            let l = number_or_pct(x, 100.0)?.clamp(0.0, 100.0);
            let (a, b) = if name == "lab" {
                (number_or_pct(y, 125.0)?, number_or_pct(z, 125.0)?)
            } else {
                space::polar(number_or_pct(y, 150.0)?.max(0.0), hue(z)?)
            };
            Some(Rgba::clipped(space::lab_to_srgb(l, a, b), alpha(p.alpha)?))
        }
        "oklab" | "oklch" => {
            let l = number_or_pct(x, 1.0)?.clamp(0.0, 1.0);
            let (a, b) = if name == "oklab" {
                (number_or_pct(y, 0.4)?, number_or_pct(z, 0.4)?)
            } else {
                space::polar(number_or_pct(y, 0.4)?.max(0.0), hue(z)?)
            };
            Some(Rgba::clipped(space::oklab_to_srgb(l, a, b), alpha(p.alpha)?))
        }
        _ => None,
    }
}

/// `x.5` up, as Chrome rounds `rgb()`'s numbers (`rgb(2.5,0,0)` is 3).
fn round_half_up(v: f64) -> f64 {
    (v + 0.5).floor()
}

/// A number, or a percentage of `full`; `none` is 0.
fn number_or_pct(a: &Arg, full: f64) -> Option<f64> {
    match a {
        Arg::Num(v) => Some(*v),
        Arg::Pct(u) => Some(u * full),
        Arg::None => Some(0.0),
        _ => None,
    }
}

/// Saturation, lightness, whiteness or blackness, as a fraction: a percentage, or a number of them.
fn fraction(a: &Arg) -> Option<f64> {
    number_or_pct(a, 100.0).map(|v| v / 100.0)
}

/// A hue in degrees, 0 to 360: a number of degrees or an angle.
fn hue(a: &Arg) -> Option<f64> {
    let deg = match a {
        Arg::Num(v) => *v,
        Arg::None => 0.0,
        Arg::Dim(v, unit) => match unit.as_str() {
            "deg" => *v,
            "grad" => v * 0.9,
            "rad" => v.to_degrees(),
            "turn" => v * 360.0,
            _ => return None,
        },
        _ => return None,
    };
    let h = deg % 360.0;
    Some(if h.is_nan() {
        0.0
    } else if h < 0.0 {
        h + 360.0
    } else {
        h
    })
}

/// The alpha after the components, 0 to 1 (1 when there's none).
fn alpha(a: Option<&Arg>) -> Option<f32> {
    match a {
        None => Some(1.0),
        Some(a) => Some(number_or_pct(a, 1.0)?.clamp(0.0, 1.0) as f32),
    }
}

/// [`alpha`], kept in 8 bits as the sRGB functions keep it: rounded in f32, so 0.7 is 179.
fn byte_alpha(a: Option<&Arg>) -> Option<f32> {
    alpha(a).map(|a| (a * 255.0).round() / 255.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(s: &str) -> Option<[u8; 4]> {
        parse(s).map(|c| [c.r, c.g, c.b, c.a].map(|v| (v * 255.0).round() as u8))
    }

    #[test]
    fn the_forms_the_overlays_write_read_as_8_bit() {
        assert_eq!(bytes("#00e5ff"), Some([0, 229, 255, 255]));
        assert_eq!(bytes("rgba(0,0,0,0.55)"), Some([0, 0, 0, 140]));
        assert_eq!(bytes("rgba(0,0,0,0.7)"), Some([0, 0, 0, 179]));
        assert_eq!(bytes("rgba(255,255,255,0.18)"), Some([255, 255, 255, 46]));
        assert_eq!(bytes(" RED "), Some([255, 0, 0, 255]));
        assert_eq!(bytes("rgb(2.5,0,0)"), Some([3, 0, 0, 255]));
    }

    #[test]
    fn what_a_canvas_refuses_is_none() {
        for s in [
            "",
            "red red",
            "#12345",
            "rgb(100%,0,0)",
            "rgb(255,0,0,)",
            "rgb(255 0 0 0.5)",
            "hsl(0,100,50)",
            "hwb(0,0%,0%)",
            "rgb(calc(255),0,0)",
            "rgb(255,0,0))",
            "inherit",
        ] {
            assert_eq!(parse(s), None, "{s}");
        }
        assert!(parse("rgb(255,0,0").is_some(), "a function open at the end closes there");
        assert!(parse("r\\gb(255,0,0)/**/").is_some(), "escapes and comments are CSS's");
    }
}
