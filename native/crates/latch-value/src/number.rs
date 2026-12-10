//! JavaScript's number conversions (ECMA-262 §7.1), as V8 performs them.

use crate::Value;

/// `StrWhiteSpaceChar`: WhiteSpace and LineTerminator (ECMA-262 §12.2, §12.3). Not Rust's
/// `char::is_whitespace`: JavaScript counts U+FEFF and excludes U+0085 and U+180E.
pub fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'
            | '\u{000A}'
            | '\u{000B}'
            | '\u{000C}'
            | '\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'
            ..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `String.prototype.trim`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `Number#toString()` / `String(n)`: shortest round-trip digits, `1e+21`, `1e-7`, `-0` → `0`.
pub fn number_to_string(n: f64) -> String {
    ryu_js::Buffer::new().format(n).to_owned()
}

/// `ToPrimitive` with no hint, for the value shapes LATCH passes: arrays and objects become their
/// `toString()`; primitives are unchanged.
pub fn to_primitive(v: &Value) -> Value {
    match v {
        Value::Array(_) | Value::Object(_) | Value::Opaque(_) => Value::Str(to_js_string(v)),
        _ => v.clone(),
    }
}

/// `String(v)`.
pub fn to_js_string(v: &Value) -> String {
    match v {
        Value::Undefined => "undefined".into(),
        Value::Null => "null".into(),
        Value::Bool(b) => if *b { "true" } else { "false" }.into(),
        Value::Num(n) => number_to_string(*n),
        Value::Str(s) => s.clone(),
        Value::Array(items) => {
            // Array.prototype.join(','): null and undefined become empty strings.
            let mut out = String::new();
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !item.is_nullish() {
                    out.push_str(&to_js_string(item));
                }
            }
            out
        }
        Value::Object(_) | Value::Opaque(_) => "[object Object]".into(),
    }
}

/// `Number(v)` (`ToNumber`).
pub fn to_number(v: &Value) -> f64 {
    match v {
        Value::Undefined => f64::NAN,
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Num(n) => *n,
        Value::Str(s) => string_to_number(s),
        Value::Array(_) | Value::Object(_) => string_to_number(&to_js_string(v)),
        Value::Opaque(_) => f64::NAN,
    }
}

/// `StringToNumber` (ECMA-262 §7.1.4.1.1): the whole string, trimmed, must be a numeric literal.
/// Empty is 0; `0x`/`0o`/`0b` take no sign; `Infinity` is case-sensitive; `1_000` is NaN.
pub fn string_to_number(s: &str) -> f64 {
    let t = s.trim_matches(is_js_space);
    if t.is_empty() {
        return 0.0;
    }
    let b = t.as_bytes();
    if b.len() > 2 && b[0] == b'0' {
        let radix = match b[1] {
            b'x' | b'X' => 16,
            b'o' | b'O' => 8,
            b'b' | b'B' => 2,
            _ => 0,
        };
        if radix != 0 {
            return parse_radix(&t[2..], radix);
        }
    }
    let (neg, body) = match b[0] {
        b'+' => (false, &t[1..]),
        b'-' => (true, &t[1..]),
        _ => (false, t),
    };
    if body == "Infinity" {
        return if neg { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    if decimal_prefix_len(body) != body.len() || body.is_empty() {
        return f64::NAN;
    }
    // Rust's parser is correctly rounded and accepts exactly this grammar once validated.
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// Digits in `radix`, exactly rounded for up to 128 bits (beyond that, accumulated in f64).
fn parse_radix(digits: &str, radix: u32) -> f64 {
    if digits.is_empty() {
        return f64::NAN;
    }
    let mut exact: u128 = 0;
    let mut overflow = false;
    let mut approx = 0f64;
    for c in digits.chars() {
        let Some(d) = c.to_digit(radix) else { return f64::NAN };
        approx = approx * f64::from(radix) + f64::from(d);
        if !overflow {
            match exact.checked_mul(u128::from(radix)).and_then(|x| x.checked_add(u128::from(d))) {
                Some(x) => exact = x,
                None => overflow = true,
            }
        }
    }
    if overflow { approx } else { exact as f64 }
}

/// Length of the longest prefix of `s` that is a `StrUnsignedDecimalLiteral` without
/// `Infinity`: `digits [. digits] [e[+-]digits]` or `. digits [e[+-]digits]`. 0 if none.
fn decimal_prefix_len(s: &str) -> usize {
    let b = s.as_bytes();
    let n = b.len();
    let mut i = 0;
    while i < n && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i;
    if i < n && b[i] == b'.' {
        let mut k = i + 1;
        while k < n && b[k].is_ascii_digit() {
            k += 1;
        }
        if int_digits > 0 || k > i + 1 {
            i = k;
        }
    }
    if i == 0 {
        return 0;
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        let mut k = i + 1;
        if k < n && (b[k] == b'+' || b[k] == b'-') {
            k += 1;
        }
        let start = k;
        while k < n && b[k].is_ascii_digit() {
            k += 1;
        }
        if k > start {
            i = k;
        }
    }
    i
}

/// `parseFloat(s)`: leading space skipped, then the longest decimal prefix (or `Infinity`), else
/// NaN. No hex: `'0x10'` is 0.
pub fn parse_float(s: &str) -> f64 {
    let t = s.trim_start_matches(is_js_space);
    let (neg, body) = match t.as_bytes().first() {
        Some(b'+') => (false, &t[1..]),
        Some(b'-') => (true, &t[1..]),
        _ => (false, t),
    };
    if body.starts_with("Infinity") {
        return if neg { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    let len = decimal_prefix_len(body);
    if len == 0 {
        return f64::NAN;
    }
    let sign_len = t.len() - body.len();
    t[..sign_len + len].parse::<f64>().unwrap_or(f64::NAN)
}

/// `Math.max(a, b)`: NaN if either is NaN, and +0 beats -0. (`f64::max` ignores NaN.)
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        // Equal, or +0 and -0 in some order: +0 wins.
        if a.is_sign_negative() { b } else { a }
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)`: NaN if either is NaN, and -0 beats +0.
pub fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        // Equal, or +0 and -0 in some order: -0 wins.
        if a.is_sign_negative() { a } else { b }
    } else if a < b {
        a
    } else {
        b
    }
}

/// `Math.pow(base, exp)`. JavaScript differs from C's `pow` in two places: a NaN exponent is
/// always NaN (C gives `pow(1, NaN) = 1`), and `±1 ** ±Infinity` is NaN (C gives 1).
pub fn js_pow(base: f64, exp: f64) -> f64 {
    if exp.is_nan() {
        return f64::NAN;
    }
    if exp == 0.0 {
        return 1.0;
    }
    if (base == 1.0 || base == -1.0) && exp.is_infinite() {
        return f64::NAN;
    }
    crate::math::pow(base, exp)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn same(a: f64, b: f64) -> bool {
        a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
    }

    #[test]
    fn max_and_min_follow_math_max_and_min() {
        // NaN poisons (f64::max would ignore it); +0 beats -0 for max, -0 beats +0 for min.
        assert!(js_max(0.0, f64::NAN).is_nan());
        assert!(js_min(f64::NAN, 1.0).is_nan());
        assert!(same(js_max(-0.0, 0.0), 0.0) && same(js_max(0.0, -0.0), 0.0));
        assert!(same(js_min(-0.0, 0.0), -0.0) && same(js_min(0.0, -0.0), -0.0));
        assert!(same(js_max(-0.0, -0.0), -0.0));
        assert!(same(js_max(1.0, 2.0), 2.0) && same(js_min(1.0, 2.0), 1.0));
    }

    #[test]
    fn pow_differs_from_c_where_javascript_does() {
        assert!(js_pow(1.0, f64::NAN).is_nan());
        assert!(js_pow(1.0, f64::INFINITY).is_nan());
        assert!(js_pow(-1.0, f64::NEG_INFINITY).is_nan());
        assert!(same(js_pow(f64::NAN, 0.0), 1.0));
        assert!(same(js_pow(0.5, 2.0), 0.25));
    }
}
