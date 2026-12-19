//! three.js's `Color` as the 3D nodes set one (src/math/Color.js, r187): from a number
//! (`setHex`), a CSS string (`setStyle`: `#rgb`, `#rrggbb`, `rgb()`, `hsl()`, a keyword) or
//! nothing it can read (left as it was). A colour is kept as three keeps it, in linear sRGB:
//! `ColorManagement` converts sRGB through `Math.pow`, which V8 takes from the platform's libm,
//! so replays compare colours within a few ulps.

use latch_value::Value;
use latch_value::number::{is_js_space, js_max, js_min, js_pow, parse_float, to_int32};

/// Linear RGB.
pub type Rgb = [f64; 3];

/// `SRGBToLinear`.
fn srgb_to_linear(c: f64) -> f64 {
    if c < 0.04045 { c * 0.0773993808 } else { js_pow(c * 0.9478672986 + 0.0521327014, 2.4) }
}

/// `setRGB(r, g, b, SRGBColorSpace)`: sRGB components, converted.
fn from_srgb(r: f64, g: f64, b: f64) -> Rgb {
    [srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)]
}

/// `setHex(hex)`.
pub fn from_hex(hex: f64) -> Rgb {
    let [r, g, b] = hex_components(hex);
    from_srgb(r, g, b)
}

/// A hex number's components, as given (not converted).
fn hex_components(hex: f64) -> Rgb {
    let h = to_int32(hex.floor());
    [f64::from((h >> 16) & 255) / 255.0, f64::from((h >> 8) & 255) / 255.0, f64::from(h & 255) / 255.0]
}

fn hue2rgb(p: f64, q: f64, mut t: f64) -> f64 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        return p + (q - p) * 6.0 * t;
    }
    if t < 1.0 / 2.0 {
        return q;
    }
    if t < 2.0 / 3.0 {
        return p + (q - p) * 6.0 * (2.0 / 3.0 - t);
    }
    p
}

fn clamp01(v: f64) -> f64 {
    js_max(0.0, js_min(1.0, v))
}

/// `setHSL(h, s, l)` in three's working space (linear): no conversion.
pub fn set_hsl(h: f64, s: f64, l: f64) -> Rgb {
    let h = ((h % 1.0) + 1.0) % 1.0;
    let (s, l) = (clamp01(s), clamp01(l));
    if s == 0.0 {
        return [l, l, l];
    }
    let p = if l <= 0.5 { l * (1.0 + s) } else { l + s - (l * s) };
    let q = (2.0 * l) - p;
    [hue2rgb(q, p, h + 1.0 / 3.0), hue2rgb(q, p, h), hue2rgb(q, p, h - 1.0 / 3.0)]
}

/// `getHSL(target)` in three's working space: `[h, s, l]` (a hue of `undefined / 6`, NaN, when
/// no component is the maximum).
pub fn get_hsl(c: Rgb) -> [f64; 3] {
    let [r, g, b] = c;
    let max = js_max(r, js_max(g, b));
    let min = js_min(r, js_min(g, b));
    let lightness = (min + max) / 2.0;
    if min == max {
        return [0.0, 0.0, lightness];
    }
    let delta = max - min;
    let saturation = if lightness <= 0.5 { delta / (max + min) } else { delta / (2.0 - max - min) };
    let hue = if max == r {
        (g - b) / delta + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / delta + 2.0
    } else if max == b {
        (r - g) / delta + 4.0
    } else {
        f64::NAN
    };
    [hue / 6.0, saturation, lightness]
}

/// A reader over a CSS colour's characters, for its regular expressions.
struct Scan<'a> {
    s: &'a [char],
    i: usize,
}

impl Scan<'_> {
    fn space(&mut self) {
        while self.i < self.s.len() && is_js_space(self.s[self.i]) {
            self.i += 1;
        }
    }
    fn eat(&mut self, c: char) -> bool {
        let hit = self.s.get(self.i) == Some(&c);
        self.i += usize::from(hit);
        hit
    }
    fn digits(&mut self) -> String {
        let start = self.i;
        while self.s.get(self.i).is_some_and(char::is_ascii_digit) {
            self.i += 1;
        }
        self.s[start..self.i].iter().collect()
    }
    /// `\d+(?:\.\d+)?|\.\d+`.
    fn number(&mut self) -> Option<String> {
        let mut out = self.digits();
        if self.s.get(self.i) == Some(&'.') && self.s.get(self.i + 1).is_some_and(char::is_ascii_digit) {
            self.i += 1;
            out.push('.');
            out += &self.digits();
        }
        (!out.is_empty()).then_some(out)
    }
    /// `\s*(?:,\s*(NUMBER)\s*)?$` after the third component: the alpha, if any, which is ignored.
    fn alpha_end(&mut self) -> bool {
        self.space();
        if self.eat(',') {
            self.space();
            if self.number().is_none() {
                return false;
            }
            self.space();
        }
        self.i == self.s.len()
    }
}

/// `rgb(255,0,0)`, `rgba(…,0.5)`: whole numbers.
fn rgb_ints(c: &[char]) -> Option<Rgb> {
    let mut s = Scan { s: c, i: 0 };
    let mut v = [0.0; 3];
    for (k, x) in v.iter_mut().enumerate() {
        s.space();
        if k > 0 {
            if !s.eat(',') {
                return None;
            }
            s.space();
        }
        let d = s.digits();
        if d.is_empty() {
            return None;
        }
        *x = js_min(255.0, parse_float(&d)) / 255.0;
    }
    s.alpha_end().then_some(v)
}

/// `rgb(100%,0%,0%)`.
fn rgb_percents(c: &[char]) -> Option<Rgb> {
    let mut s = Scan { s: c, i: 0 };
    let mut v = [0.0; 3];
    for (k, x) in v.iter_mut().enumerate() {
        s.space();
        if k > 0 {
            if !s.eat(',') {
                return None;
            }
            s.space();
        }
        let n = s.number()?;
        if !s.eat('%') {
            return None;
        }
        *x = js_min(100.0, parse_float(&n)) / 100.0;
    }
    s.alpha_end().then_some(v)
}

/// `hsl(120,50%,50%)`, the hue signed.
fn hsl(c: &[char]) -> Option<Rgb> {
    let mut s = Scan { s: c, i: 0 };
    s.space();
    let sign = if s.eat('-') {
        "-"
    } else {
        s.eat('+');
        ""
    };
    let h = format!("{sign}{}", s.number()?);
    let mut sl = [0.0; 2];
    for x in &mut sl {
        s.space();
        if !s.eat(',') {
            return None;
        }
        s.space();
        let n = s.number()?;
        if !s.eat('%') {
            return None;
        }
        *x = parse_float(&n) / 100.0;
    }
    s.alpha_end().then(|| set_hsl(parse_float(&h) / 360.0, sl[0], sl[1]))
}

/// `setStyle(style)`: the colour, or `None` where three warns and leaves it as it was.
pub fn from_style(style: &str) -> Option<Rgb> {
    style_components(style).map(|[r, g, b]| from_srgb(r, g, b))
}

/// `setStyle(style, LinearSRGBColorSpace)`: the components as written, not converted (Gaussian
/// Splat's tint, a display value).
pub fn from_style_linear(style: &str) -> Option<Rgb> {
    style_components(style)
}

/// A CSS colour's components as written, in its own space (sRGB unless said otherwise).
fn style_components(style: &str) -> Option<Rgb> {
    let c: Vec<char> = style.chars().collect();
    let word = c.iter().take_while(|ch| ch.is_ascii_alphanumeric() || **ch == '_').count();
    // `/^(\w+)\(([^\)]*)\)/`: a model and its components up to the first `)`.
    if word > 0
        && c.get(word) == Some(&'(')
        && let Some(close) = c[word + 1..].iter().position(|ch| *ch == ')')
    {
        let name: String = c[..word].iter().collect();
        let comps = &c[word + 1..word + 1 + close];
        return match name.as_str() {
            "rgb" | "rgba" => rgb_ints(comps).or_else(|| rgb_percents(comps)),
            "hsl" | "hsla" => hsl(comps),
            _ => None,
        };
    }
    if let Some(hex) = style.strip_prefix('#')
        && !hex.is_empty()
        && hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        let digit = |i: usize| f64::from(u8::from_str_radix(&hex[i..=i], 16).unwrap_or(0));
        return match hex.len() {
            3 => Some([digit(0) / 15.0, digit(1) / 15.0, digit(2) / 15.0]),
            6 => Some(hex_components(f64::from(u32::from_str_radix(hex, 16).unwrap_or(0)))),
            _ => None,
        };
    }
    if style.is_empty() {
        return None;
    }
    // `_colorKeywords[style.toLowerCase()]`, a plain object: its prototype's all-lowercase names
    // are found too, and `setHex` of a function or an object is black.
    let lower = style.to_lowercase();
    if lower == "constructor" || lower == "__proto__" {
        return Some(hex_components(f64::NAN));
    }
    KEYWORDS.binary_search_by(|(k, _)| (*k).cmp(&lower)).ok().map(|i| hex_components(f64::from(KEYWORDS[i].1)))
}

/// `color.set(value)`: a number or a string read; anything else leaves `current`.
pub fn set(current: Rgb, value: &Value) -> Rgb {
    match value {
        Value::Num(n) => from_hex(*n),
        Value::Str(s) => from_style(s).unwrap_or(current),
        _ => current,
    }
}

/// `new THREE.Color(value)`: white, then `set(value)`.
pub fn new(value: &Value) -> Rgb {
    set([1.0; 3], value)
}

/// As a description writes a colour prop (a material's, a light's): its numbers.
pub fn value(c: Rgb) -> Value {
    Value::array(c.iter().map(|x| Value::Num(*x)).collect())
}

/// A colour read back from a prop.
pub fn of(v: &Value) -> Rgb {
    match v {
        Value::Array(xs) if xs.len() == 3 => [0, 1, 2].map(|i| xs[i].as_num().unwrap_or(f64::NAN)),
        _ => [1.0; 3],
    }
}

/// A colour on its own (a scene's background): `{ kind: 'Color', rgb }`.
pub fn object(c: Rgb) -> Value {
    let mut m = latch_value::Map::new();
    m.insert("kind".into(), Value::Str("Color".into()));
    m.insert("rgb".into(), value(c));
    Value::object(m)
}

/// three.js r187's `_colorKeywords` (src/math/Color.js), sorted for a binary search.
const KEYWORDS: [(&str, u32); 148] = [
    ("aliceblue", 0xf0f8ff),
    ("antiquewhite", 0xfaebd7),
    ("aqua", 0x00ffff),
    ("aquamarine", 0x7fffd4),
    ("azure", 0xf0ffff),
    ("beige", 0xf5f5dc),
    ("bisque", 0xffe4c4),
    ("black", 0x000000),
    ("blanchedalmond", 0xffebcd),
    ("blue", 0x0000ff),
    ("blueviolet", 0x8a2be2),
    ("brown", 0xa52a2a),
    ("burlywood", 0xdeb887),
    ("cadetblue", 0x5f9ea0),
    ("chartreuse", 0x7fff00),
    ("chocolate", 0xd2691e),
    ("coral", 0xff7f50),
    ("cornflowerblue", 0x6495ed),
    ("cornsilk", 0xfff8dc),
    ("crimson", 0xdc143c),
    ("cyan", 0x00ffff),
    ("darkblue", 0x00008b),
    ("darkcyan", 0x008b8b),
    ("darkgoldenrod", 0xb8860b),
    ("darkgray", 0xa9a9a9),
    ("darkgreen", 0x006400),
    ("darkgrey", 0xa9a9a9),
    ("darkkhaki", 0xbdb76b),
    ("darkmagenta", 0x8b008b),
    ("darkolivegreen", 0x556b2f),
    ("darkorange", 0xff8c00),
    ("darkorchid", 0x9932cc),
    ("darkred", 0x8b0000),
    ("darksalmon", 0xe9967a),
    ("darkseagreen", 0x8fbc8f),
    ("darkslateblue", 0x483d8b),
    ("darkslategray", 0x2f4f4f),
    ("darkslategrey", 0x2f4f4f),
    ("darkturquoise", 0x00ced1),
    ("darkviolet", 0x9400d3),
    ("deeppink", 0xff1493),
    ("deepskyblue", 0x00bfff),
    ("dimgray", 0x696969),
    ("dimgrey", 0x696969),
    ("dodgerblue", 0x1e90ff),
    ("firebrick", 0xb22222),
    ("floralwhite", 0xfffaf0),
    ("forestgreen", 0x228b22),
    ("fuchsia", 0xff00ff),
    ("gainsboro", 0xdcdcdc),
    ("ghostwhite", 0xf8f8ff),
    ("gold", 0xffd700),
    ("goldenrod", 0xdaa520),
    ("gray", 0x808080),
    ("green", 0x008000),
    ("greenyellow", 0xadff2f),
    ("grey", 0x808080),
    ("honeydew", 0xf0fff0),
    ("hotpink", 0xff69b4),
    ("indianred", 0xcd5c5c),
    ("indigo", 0x4b0082),
    ("ivory", 0xfffff0),
    ("khaki", 0xf0e68c),
    ("lavender", 0xe6e6fa),
    ("lavenderblush", 0xfff0f5),
    ("lawngreen", 0x7cfc00),
    ("lemonchiffon", 0xfffacd),
    ("lightblue", 0xadd8e6),
    ("lightcoral", 0xf08080),
    ("lightcyan", 0xe0ffff),
    ("lightgoldenrodyellow", 0xfafad2),
    ("lightgray", 0xd3d3d3),
    ("lightgreen", 0x90ee90),
    ("lightgrey", 0xd3d3d3),
    ("lightpink", 0xffb6c1),
    ("lightsalmon", 0xffa07a),
    ("lightseagreen", 0x20b2aa),
    ("lightskyblue", 0x87cefa),
    ("lightslategray", 0x778899),
    ("lightslategrey", 0x778899),
    ("lightsteelblue", 0xb0c4de),
    ("lightyellow", 0xffffe0),
    ("lime", 0x00ff00),
    ("limegreen", 0x32cd32),
    ("linen", 0xfaf0e6),
    ("magenta", 0xff00ff),
    ("maroon", 0x800000),
    ("mediumaquamarine", 0x66cdaa),
    ("mediumblue", 0x0000cd),
    ("mediumorchid", 0xba55d3),
    ("mediumpurple", 0x9370db),
    ("mediumseagreen", 0x3cb371),
    ("mediumslateblue", 0x7b68ee),
    ("mediumspringgreen", 0x00fa9a),
    ("mediumturquoise", 0x48d1cc),
    ("mediumvioletred", 0xc71585),
    ("midnightblue", 0x191970),
    ("mintcream", 0xf5fffa),
    ("mistyrose", 0xffe4e1),
    ("moccasin", 0xffe4b5),
    ("navajowhite", 0xffdead),
    ("navy", 0x000080),
    ("oldlace", 0xfdf5e6),
    ("olive", 0x808000),
    ("olivedrab", 0x6b8e23),
    ("orange", 0xffa500),
    ("orangered", 0xff4500),
    ("orchid", 0xda70d6),
    ("palegoldenrod", 0xeee8aa),
    ("palegreen", 0x98fb98),
    ("paleturquoise", 0xafeeee),
    ("palevioletred", 0xdb7093),
    ("papayawhip", 0xffefd5),
    ("peachpuff", 0xffdab9),
    ("peru", 0xcd853f),
    ("pink", 0xffc0cb),
    ("plum", 0xdda0dd),
    ("powderblue", 0xb0e0e6),
    ("purple", 0x800080),
    ("rebeccapurple", 0x663399),
    ("red", 0xff0000),
    ("rosybrown", 0xbc8f8f),
    ("royalblue", 0x4169e1),
    ("saddlebrown", 0x8b4513),
    ("salmon", 0xfa8072),
    ("sandybrown", 0xf4a460),
    ("seagreen", 0x2e8b57),
    ("seashell", 0xfff5ee),
    ("sienna", 0xa0522d),
    ("silver", 0xc0c0c0),
    ("skyblue", 0x87ceeb),
    ("slateblue", 0x6a5acd),
    ("slategray", 0x708090),
    ("slategrey", 0x708090),
    ("snow", 0xfffafa),
    ("springgreen", 0x00ff7f),
    ("steelblue", 0x4682b4),
    ("tan", 0xd2b48c),
    ("teal", 0x008080),
    ("thistle", 0xd8bfd8),
    ("tomato", 0xff6347),
    ("turquoise", 0x40e0d0),
    ("violet", 0xee82ee),
    ("wheat", 0xf5deb3),
    ("white", 0xffffff),
    ("whitesmoke", 0xf5f5f5),
    ("yellow", 0xffff00),
    ("yellowgreen", 0x9acd32),
];
