//! DMX512's pure parts (`registry/outputs/dmx-out/dmx.ts`): the frames each USB interface takes,
//! and placing levels and fixtures into a universe. Wire formats as the node-dmx drivers send them:
//! a Pro-style widget (ENTTEC DMX USB Pro, DMXKing ultraDMX) takes `0x7E, label, length LSB,
//! length MSB, start code, channels…, 0xE7` and makes the break itself; Open DMX (ENTTEC's FTDI
//! cable) takes the start code and the channels after a break the host makes.

use latch_value::Value;
use latch_value::number::{is_js_space, js_round, js_trim, to_js_string, to_number};

pub const CHANNELS: usize = 512;

/// An interface, by its `interface` control's value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Interface {
    EnttecPro,
    DmxkingA,
    DmxkingB,
    OpenDmx,
}

impl Interface {
    /// `isInterface(v) ? v : 'enttec-pro'`.
    pub fn of(v: &Value) -> Interface {
        match v {
            Value::Str(s) => match s.as_str() {
                "dmxking-a" => Interface::DmxkingA,
                "dmxking-b" => Interface::DmxkingB,
                "open-dmx" => Interface::OpenDmx,
                _ => Interface::EnttecPro,
            },
            _ => Interface::EnttecPro,
        }
    }
}

/// `frameFor(kind, universe)`: what to write for one frame.
pub fn frame_for(kind: Interface, universe: &[u8; CHANNELS]) -> Vec<u8> {
    let label = match kind {
        Interface::OpenDmx => {
            let mut out = vec![0u8; 1 + CHANNELS];
            out[1..].copy_from_slice(universe);
            return out;
        }
        Interface::EnttecPro => 6,
        Interface::DmxkingA => 100,
        Interface::DmxkingB => 101,
    };
    let length = 1 + CHANNELS;
    let mut out = Vec::with_capacity(4 + length + 1);
    out.extend([0x7e, label, (length & 0xff) as u8, ((length >> 8) & 0xff) as u8, 0]);
    out.extend_from_slice(universe);
    out.push(0xe7);
    out
}

/// 0–255, rounded, NaN to 0, as a `Uint8Array` stores an already clamped value.
fn clamp_byte(x: f64) -> u8 {
    if x.is_nan() { 0 } else { x.clamp(0.0, 255.0) as u8 }
}

/// `level(v, unit)`: a channel level, 0–255, or 0–1 scaled when `unit`. Not a number is 0.
pub fn level(v: &Value, unit: bool) -> u8 {
    let n = match v {
        Value::Num(n) => *n,
        Value::Bool(b) => f64::from(u8::from(*b)),
        v => to_number(v),
    };
    if !n.is_finite() {
        return 0;
    }
    clamp_byte(js_round(if unit { n * 255.0 } else { n }))
}

/// `address(v, fallback)`: 1–512 from anything; not a number is the fallback.
pub fn address(v: &Value, fallback: usize) -> usize {
    let n = js_round(to_number(v));
    if n.is_finite() { n.clamp(1.0, CHANNELS as f64) as usize } else { fallback }
}

/// `universeFrom(values, start, unit)`: a list of levels (or a typed array) placed from `start`
/// (1-based); past channel 512 dropped, `null`/`undefined` left at 0.
pub fn universe_from(values: &Value, start: usize, unit: bool) -> [u8; CHANNELS] {
    let mut out = [0u8; CHANNELS];
    let list: Vec<Value> = match values {
        Value::Array(a) => a.to_vec(),
        Value::Bytes(b) => b.iter().map(|x| Value::Num(f64::from(*x))).collect(),
        Value::F32(f) => f.iter().map(|x| Value::Num(f64::from(*x))).collect(),
        _ => return out,
    };
    let from = address(&Value::Num(start as f64), 1) - 1;
    for (i, v) in list.iter().enumerate().take(CHANNELS.saturating_sub(from)) {
        if !v.is_nullish() {
            out[from + i] = level(v, unit);
        }
    }
    out
}

/// A layout token (`Token` in dmx.ts).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Token {
    /// `d r g b w s p t P T -`.
    Ch(char),
    /// A channel held at this value.
    Fixed(u8),
}

/// `parseLayout(text)`: the fixture's channels as its manual lists them.
pub fn parse_layout(text: &Value) -> Vec<Token> {
    let s = if text.is_nullish() { String::new() } else { to_js_string(text) };
    js_trim(&s)
        .split(|c: char| is_js_space(c) || c == ',')
        .filter(|raw| !raw.is_empty())
        .filter_map(|raw| {
            if raw.bytes().all(|b| b.is_ascii_digit()) {
                // `Math.min(255, Number(raw))`: a long one is Infinity.
                return Some(Token::Fixed(raw.parse::<f64>().map_or(255.0, |n| n.min(255.0)) as u8));
            }
            let mut chars = raw.chars();
            let (Some(c), None) = (chars.next(), chars.next()) else { return None };
            match c {
                'd' | 'r' | 'g' | 'b' | 'w' | 's' | 'p' | 't' | 'P' | 'T' | '-' => Some(Token::Ch(c)),
                'D' | 'R' | 'G' | 'B' | 'W' | 'S' => Some(Token::Ch(c.to_ascii_lowercase())),
                _ => None,
            }
        })
        .collect()
}

/// `layoutWidth(layout)`: 16-bit pan and tilt take two channels.
pub fn layout_width(layout: &[Token]) -> usize {
    layout.iter().map(|t| if matches!(t, Token::Ch('P' | 'T')) { 2 } else { 1 }).sum()
}

/// `FixtureLevels`.
#[derive(Debug, Clone, Copy)]
pub struct Levels {
    pub rgb: [f64; 3],
    pub dimmer: f64,
    pub white: f64,
    pub strobe: f64,
    pub pan: f64,
    pub tilt: f64,
}

/// `unit(x)`: 0–1, not finite 0.
fn unit(x: f64) -> f64 {
    if x.is_finite() { x.clamp(0.0, 1.0) } else { 0.0 }
}

/// `byte(x)`: 0–1 to 0–255.
fn byte(x: f64) -> u8 {
    clamp_byte(js_round(x * 255.0))
}

/// `writeFixture(universe, start, layout, v)`: with no dimmer channel the dimmer scales the
/// colour; channels past 512 dropped.
pub fn write_fixture(universe: &mut [u8; CHANNELS], start: usize, layout: &[Token], v: &Levels) {
    let k = if layout.contains(&Token::Ch('d')) { 1.0 } else { unit(v.dimmer) };
    let mut at = start as i64 - 1;
    let mut put = |x: u8| {
        if (0..CHANNELS as i64).contains(&at) {
            universe[at as usize] = x;
        }
        at += 1;
    };
    for t in layout {
        match *t {
            Token::Fixed(n) => put(n),
            Token::Ch('-') => put(0),
            Token::Ch('d') => put(byte(unit(v.dimmer))),
            Token::Ch('r') => put(byte(unit(v.rgb[0]) * k)),
            Token::Ch('g') => put(byte(unit(v.rgb[1]) * k)),
            Token::Ch('b') => put(byte(unit(v.rgb[2]) * k)),
            Token::Ch('w') => put(byte(unit(v.white) * k)),
            Token::Ch('s') => put(byte(unit(v.strobe))),
            Token::Ch('p') => put(byte(unit(v.pan))),
            Token::Ch('t') => put(byte(unit(v.tilt))),
            Token::Ch(c) => {
                let fine = js_round(unit(if c == 'P' { v.pan } else { v.tilt }) * 65535.0) as u32;
                put((fine >> 8) as u8);
                put((fine & 0xff) as u8);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// Against the app's own `dmx.ts` (values printed from it, 2026-12-15).
    #[test]
    fn frames_and_universes_as_the_app_makes_them() {
        let list = Value::array(
            [
                Value::Num(1.0),
                Value::Num(2.5),
                Value::from("3"),
                Value::Null,
                Value::Bool(true),
                Value::Num(-1.0),
                Value::Num(300.0),
                Value::Num(f64::NAN),
                Value::Num(0.5),
            ]
            .to_vec(),
        );
        let u = universe_from(&list, 510, false);
        assert_eq!(u[505..], [0, 0, 0, 0, 1, 3, 3]);
        let v = universe_from(&Value::F32(Arc::new(vec![0.5, 1.2, -0.1])), 1, true);
        assert_eq!(v[..4], [128, 255, 0, 0]);
        let w = universe_from(&Value::Bytes(Arc::new(vec![7, 8])), 0, false);
        assert_eq!(w[..3], [7, 8, 0]);

        let f = frame_for(Interface::EnttecPro, &u);
        assert_eq!((f.len(), &f[..6], &f[512..]), (518, &[126, 6, 1, 2, 0, 0][..], &[0, 0, 1, 3, 3, 231][..]));
        let o = frame_for(Interface::OpenDmx, &u);
        assert_eq!((o.len(), &o[..3], &o[509..]), (513, &[0, 0, 0][..], &[0, 1, 3, 3][..]));
        let b = frame_for(Interface::of(&Value::from("dmxking-b")), &u);
        assert_eq!((b[1], b.len()), (101, 518));
        assert_eq!(Interface::of(&Value::from("nope")), Interface::EnttecPro);

        let levels = [
            level(&Value::from("0.5"), true),
            level(&Value::Bool(false), false),
            level(&Value::Num(127.5), false),
            level(&Value::Num(-0.5), false),
            level(&Value::object(Default::default()), false),
            level(&Value::array(vec![Value::Num(3.0)]), false),
        ];
        assert_eq!(levels, [128, 0, 128, 0, 0, 3]);
        let addresses = [
            address(&Value::Undefined, 1),
            address(&Value::Null, 1),
            address(&Value::from("7.5"), 1),
            address(&Value::Num(-3.0), 1),
            address(&Value::Num(f64::INFINITY), 9),
        ];
        assert_eq!(addresses, [1, 1, 8, 1, 9]);
    }
}
