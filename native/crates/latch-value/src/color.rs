//! Colours as the app reads them (`parseColor` in services/visual/fxUniforms.ts): shader colour
//! uniforms, DMX Fixture.

use crate::Value;
use crate::number::{js_trim, to_number};

/// `Number(x) || 0`: NaN and -0 to 0.
fn or_zero(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() { 0.0 } else { x }
}

/// `parseColor(raw)`: `#rgb`, `#rrggbb` or `[r, g, b]` (0–1), else none.
pub fn parse_color(raw: &Value) -> Option<[f64; 3]> {
    if let Value::Array(a) = raw
        && a.len() >= 3
    {
        return Some([0, 1, 2].map(|i| or_zero(to_number(&a[i]))));
    }
    let Value::Str(s) = raw else { return None };
    let h = js_trim(s);
    let h = h.strip_prefix('#').unwrap_or(h);
    // Doubled code unit by code unit when it's three long; anything not ASCII fails the test after.
    let h: String = if h.encode_utf16().count() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.into() };
    if h.len() != 6 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |i: usize| f64::from(u8::from_str_radix(&h[i..i + 2], 16).expect("hex")) / 255.0;
    Some([byte(0), byte(2), byte(4)])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_parse_as_the_app_parses_them() {
        assert_eq!(parse_color(&" #F00 ".into()), Some([1.0, 0.0, 0.0]));
        assert_eq!(parse_color(&"00ff00".into()), Some([0.0, 1.0, 0.0]));
        assert_eq!(parse_color(&"#12345".into()), None);
        assert_eq!(parse_color(&"#é1".into()), None);
        assert_eq!(parse_color(&"red".into()), None);
        let arr = Value::array(vec![Value::Num(0.5), Value::from("2"), Value::Num(f64::NAN)]);
        assert_eq!(parse_color(&arr), Some([0.5, 2.0, 0.0]));
        assert_eq!(parse_color(&Value::array(vec![Value::Num(1.0), Value::Num(2.0)])), None);
    }
}
