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

/// `Math.round`: halves go up (towards +∞), and a result of zero from a negative keeps its sign.
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    // x - floor(x) is exact for every finite double.
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// `ToInt32` (what `|`, `&`, `<<` and friends apply): truncate, then wrap modulo 2^32.
pub fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    let m = x.trunc().rem_euclid(4_294_967_296.0);
    m as u32 as i32
}

/// `ToUint32` (what `>>>` applies).
pub fn to_uint32(x: f64) -> u32 {
    to_int32(x) as u32
}

/// `Number.prototype.toFixed(digits)` for `digits` in 0..=100. The value's exact decimal expansion
/// is rounded half up (ECMA-262: "if there are two such n, pick the larger n"), so `(0.25).toFixed(1)`
/// is `"0.3"` and `(1.005).toFixed(2)` is `"1.00"` (1.005 is really 1.00499…).
pub fn to_fixed(x: f64, digits: usize) -> String {
    if !x.is_finite() {
        return number_to_string(x);
    }
    let neg = x < 0.0;
    let x = x.abs();
    if x >= 1e21 {
        let s = number_to_string(x);
        return if neg { format!("-{s}") } else { s };
    }
    // 1100 places hold every finite double's expansion exactly (at most 1074 after the point).
    let exact = format!("{x:.1100}");
    let (int_part, frac_part) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits_v: Vec<u8> = int_part.bytes().chain(frac_part.bytes().take(digits)).collect();
    let round_up = frac_part.as_bytes().get(digits).is_some_and(|d| *d >= b'5');
    if round_up {
        let mut i = digits_v.len();
        loop {
            if i == 0 {
                digits_v.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits_v[i] == b'9' {
                digits_v[i] = b'0';
            } else {
                digits_v[i] += 1;
                break;
            }
        }
    }
    let int_len = digits_v.len() - digits;
    let mut out = String::with_capacity(digits_v.len() + 2);
    if neg {
        out.push('-');
    }
    // The integer part has no leading zeros except a lone 0 (format! wrote it that way; a carry only adds a 1).
    out.push_str(std::str::from_utf8(&digits_v[..int_len]).expect("ascii digits"));
    if digits > 0 {
        out.push('.');
        out.push_str(std::str::from_utf8(&digits_v[int_len..]).expect("ascii digits"));
    }
    out
}

/// `Number.prototype.toExponential()` with no argument: the shortest round-trip digits as
/// `d[.ddd]e±x` (`0.25` → `"2.5e-1"`, `1e-7` → `"1e-7"`, `0` → `"0e+0"`).
pub fn to_exponential(x: f64) -> String {
    if !x.is_finite() {
        return number_to_string(x);
    }
    if x == 0.0 {
        return "0e+0".into();
    }
    let s = number_to_string(x.abs());
    let (digits, exp) = match s.split_once('e') {
        Some((mant, e)) => (mant.replace('.', ""), e.parse::<i32>().expect("ryu exponent")),
        None => {
            let (int_part, frac_part) = s.split_once('.').unwrap_or((&s, ""));
            let all = format!("{int_part}{frac_part}");
            let lead = all.bytes().take_while(|b| *b == b'0').count();
            let exp = int_part.len() as i32 - lead as i32 - 1;
            (all[lead..].trim_end_matches('0').to_owned(), exp)
        }
    };
    let digits = if digits.is_empty() { "0".to_owned() } else { digits };
    let mant = if digits.len() > 1 { format!("{}.{}", &digits[..1], &digits[1..]) } else { digits };
    let sign = if x < 0.0 { "-" } else { "" };
    let esign = if exp < 0 { "-" } else { "+" };
    format!("{sign}{mant}e{esign}{}", exp.abs())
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

    #[test]
    fn round_matches_math_round() {
        for (x, want) in [
            (2.5, 3.0),
            (-2.5, -2.0),
            (0.49999999999999994, 0.0),
            (-0.4, -0.0),
            (1.5, 2.0),
            (4503599627370497.0, 4503599627370497.0),
        ] {
            assert!(same(js_round(x), want), "{x}");
        }
        assert!(js_round(-0.5).is_sign_negative());
        assert!(js_round(f64::NAN).is_nan());
    }

    #[test]
    fn int32_wraps() {
        assert_eq!(to_int32(-3.7), -3);
        assert_eq!(to_int32(4294967296.0 + 5.0), 5);
        assert_eq!(to_int32(2147483648.0), -2147483648);
        assert_eq!(to_int32(f64::NAN), 0);
        assert_eq!(to_int32(-1.0) & 255, 255);
        assert_eq!(to_uint32(-1.0), 4294967295);
    }

    #[test]
    fn to_fixed_matches_js() {
        let cases: &[(f64, usize, &str)] = &[
            (0.25, 1, "0.3"),
            (2.5, 0, "3"),
            (-2.5, 0, "-3"),
            (1.005, 2, "1.00"),
            (0.1 + 0.2, 1, "0.3"),
            (0.0, 2, "0.00"),
            (-0.0, 2, "0.00"),
            (-1e-10, 2, "-0.00"),
            (1e21, 2, "1e+21"),
            (-1e21, 2, "-1e+21"),
            (9.995, 2, "9.99"),
            (99.5, 0, "100"),
            (1732345678123.0, 0, "1732345678123"),
            (123.456, 5, "123.45600"),
            (1e-7, 20, "0.00000010000000000000"),
        ];
        for (x, d, want) in cases {
            assert_eq!(to_fixed(*x, *d), *want, "({x}).toFixed({d})");
        }
        assert_eq!(to_fixed(f64::NAN, 2), "NaN");
        assert_eq!(to_fixed(f64::NEG_INFINITY, 2), "-Infinity");
    }

    #[test]
    fn to_exponential_matches_js() {
        for (x, want) in [
            (0.25, "2.5e-1"),
            (1e-7, "1e-7"),
            (0.0, "0e+0"),
            (1.0, "1e+0"),
            (123.0, "1.23e+2"),
            (1e21, "1e+21"),
            (-0.5, "-5e-1"),
            (1732345678123.0, "1.732345678123e+12"),
            (0.1, "1e-1"),
            (120.0, "1.2e+2"),
        ] {
            assert_eq!(to_exponential(x), want, "{x}");
        }
    }
}
