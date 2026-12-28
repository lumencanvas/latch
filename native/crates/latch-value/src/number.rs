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

/// `s.trimEnd()`.
pub fn js_trim_end(s: &str) -> &str {
    s.trim_end_matches(is_js_space)
}

/// `Number#toString()` / `String(n)`: shortest round-trip digits, `1e+21`, `1e-7`, `-0` → `0`.
pub fn number_to_string(n: f64) -> String {
    ryu_js::Buffer::new().format(n).to_owned()
}

/// `ToPrimitive` with no hint, for the value shapes LATCH passes: arrays and objects become their
/// `toString()`; primitives are unchanged.
pub fn to_primitive(v: &Value) -> Value {
    match v {
        Value::Array(_) | Value::Object(_) | Value::Opaque(_) | Value::Bytes(_) | Value::F32(_) | Value::Blob(_) => {
            Value::Str(to_js_string(v))
        }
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
        // TypedArray.prototype.join(',').
        Value::Bytes(b) => b.iter().map(u8::to_string).collect::<Vec<_>>().join(","),
        Value::F32(f) => f.iter().map(|x| number_to_string(f64::from(*x))).collect::<Vec<_>>().join(","),
        Value::Blob(_) => "[object Blob]".into(),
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
        Value::Array(_) | Value::Object(_) | Value::Bytes(_) | Value::F32(_) => string_to_number(&to_js_string(v)),
        Value::Opaque(_) | Value::Blob(_) => f64::NAN,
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

/// `Math.hypot(...values)` as V8 computes it (builtins/math.tq): each over the largest, squared
/// and summed with Kahan's compensation, the root times the largest. Not libm's `hypot`, which
/// rounds differently in the last place.
pub fn js_hypot(values: &[f64]) -> f64 {
    let mut max = 0.0f64;
    let mut nan = false;
    for v in values {
        if v.is_nan() {
            nan = true;
        } else if v.abs() > max {
            max = v.abs();
        }
    }
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if nan {
        return f64::NAN;
    }
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut compensation) = (0.0f64, 0.0f64);
    for v in values {
        let n = v.abs() / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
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

/// `x.toFixed(digits)` with `digits` as JavaScript takes it (`ToIntegerOrInfinity`): a count
/// outside 0 to 100 throws a `RangeError`, whose message (V8's) is the error.
pub fn to_fixed_js(x: f64, digits: f64) -> Result<String, String> {
    let f = if digits.is_nan() { 0.0 } else { digits.trunc() };
    if !(0.0..=100.0).contains(&f) {
        return Err("toFixed() digits argument must be between 0 and 100".to_owned());
    }
    Ok(to_fixed(x, f as usize))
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

/// The value of an ASCII digit in `radix` (2–36), if it is one.
fn digit_in(c: u8, radix: u32) -> Option<u32> {
    let d = match c {
        b'0'..=b'9' => u32::from(c - b'0'),
        b'a'..=b'z' => u32::from(c - b'a') + 10,
        b'A'..=b'Z' => u32::from(c - b'A') + 10,
        _ => return None,
    };
    (d < radix).then_some(d)
}

/// Whether V8 on this machine fuses the multiply-add of `parseInt`'s other radices (3, 7, 36, …):
/// its arm64 builds do, its x86-64 builds don't.
pub const V8_FUSES_PARSE_INT: bool = cfg!(target_arch = "aarch64");

/// `parseInt(s, radix)`, computed as V8 computes it on this machine: radix 10 correctly rounded,
/// the power-of-two radices exactly with round-half-even, and the rest by V8's chunked 32-bit
/// multiply-add, which the spec lets drift above 2^53 (and which rounds as the machine's V8 does,
/// [`V8_FUSES_PARSE_INT`]).
pub fn parse_int(s: &str, radix: f64) -> f64 {
    parse_int_as(s, radix, V8_FUSES_PARSE_INT)
}

/// [`parse_int`] as V8 computes it on a machine that fuses the multiply-add (`fused`: arm64) or
/// doesn't (x86-64): what a recording made on that machine holds.
pub fn parse_int_as(s: &str, radix: f64, fused: bool) -> f64 {
    let s = s.trim_start_matches(is_js_space);
    let (negative, s) = match s.as_bytes().first() {
        Some(b'-') => (true, &s[1..]),
        Some(b'+') => (false, &s[1..]),
        _ => (false, s),
    };
    let mut r = to_int32(radix);
    let mut strip_prefix = true;
    if r != 0 {
        if !(2..=36).contains(&r) {
            return f64::NAN;
        }
        if r != 16 {
            strip_prefix = false;
        }
    } else {
        r = 10;
    }
    let mut s = s.as_bytes();
    if strip_prefix && s.len() >= 2 && s[0] == b'0' && (s[1] == b'x' || s[1] == b'X') {
        s = &s[2..];
        r = 16;
    }
    let radix = r as u32;
    let end = s.iter().position(|&c| digit_in(c, radix).is_none()).unwrap_or(s.len());
    let digits = &s[..end];
    if digits.is_empty() {
        return f64::NAN;
    }
    let magnitude = match radix {
        10 => {
            let text = std::str::from_utf8(digits).expect("ASCII digits");
            string_to_number(text)
        }
        2 | 4 | 8 | 16 | 32 => power_of_two(digits, radix),
        _ => generic_radix(digits, radix, fused),
    };
    if negative { -magnitude } else { magnitude }
}

/// V8's `InternalStringToIntDouble`: exact while it fits in 53 bits, then round half to even on
/// the dropped bits and the digits after them.
fn power_of_two(digits: &[u8], radix: u32) -> f64 {
    let log2 = radix.trailing_zeros() as i32;
    let mut number: i64 = 0;
    let mut exponent: i32 = 0;
    let mut i = 0;
    while i < digits.len() {
        number = number * i64::from(radix) + i64::from(digit_in(digits[i], radix).expect("a digit"));
        let mut overflow = (number >> 53) as i32;
        if overflow != 0 {
            let mut overflow_bits = 1;
            while overflow > 1 {
                overflow_bits += 1;
                overflow >>= 1;
            }
            let dropped_mask = (1i64 << overflow_bits) - 1;
            let dropped = number & dropped_mask;
            number >>= overflow_bits;
            exponent = overflow_bits;
            let mut zero_tail = true;
            for &c in &digits[i + 1..] {
                zero_tail = zero_tail && c == b'0';
                exponent += log2;
            }
            let middle = 1i64 << (overflow_bits - 1);
            if dropped > middle || (dropped == middle && ((number & 1) != 0 || !zero_tail)) {
                number += 1;
            }
            if number & (1i64 << 53) != 0 {
                exponent += 1;
                number >>= 1;
            }
            break;
        }
        i += 1;
    }
    libm::ldexp(number as f64, exponent)
}

/// V8's `HandleGenericCase`: digits gathered into 32-bit parts while the multiplier stays below
/// 2^32 / 36, each part folded in as `result * multiplier + part`.
///
/// That line is compiled to one fused multiply-add where the CPU has one: V8's arm64 builds fuse
/// it, its x86-64 builds (baseline, no FMA) don't. Above 2^53 the two round differently, so
/// `fused` says which (measured: Node 22 on arm64 matches only fused).
fn generic_radix(digits: &[u8], radix: u32, fused: bool) -> f64 {
    const MAX_MULTIPLIER: u32 = 0xFFFF_FFFF / 36;
    let mut result = 0.0f64;
    let mut i = 0;
    while i < digits.len() {
        let (mut part, mut multiplier) = (0u32, 1u32);
        while i < digits.len() {
            let m = multiplier * radix;
            if m > MAX_MULTIPLIER {
                break;
            }
            part = part * radix + digit_in(digits[i], radix).expect("a digit");
            multiplier = m;
            i += 1;
        }
        let (multiplier, part) = (f64::from(multiplier), f64::from(part));
        result = if fused { result.mul_add(multiplier, part) } else { result * multiplier + part };
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn same(a: f64, b: f64) -> bool {
        a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
    }

    #[test]
    fn parse_int_rounds_as_each_machine_s_v8_does() {
        // Node 22 on x86-64 (CI) and on arm64, for the same strings: past 2^53 the fused
        // multiply-add rounds differently, whichever machine computes it here.
        let cases = [
            ("9007199254740993", 17.0, 25765939318491288000.0, 25765939318491283000.0),
            ("ffffffffffffff", 35.0, 1.82626990692767e21, 1.8262699069276697e21),
            ("22222222222222222222222222222222222222", 36.0, 7.878743838007807e57, 7.878743838007805e57),
        ];
        for (text, radix, x86, arm) in cases {
            assert!(same(parse_int_as(text, radix, false), x86), "{text} in {radix}, unfused");
            assert!(same(parse_int_as(text, radix, true), arm), "{text} in {radix}, fused");
            let here = if V8_FUSES_PARSE_INT { arm } else { x86 };
            assert!(same(parse_int(text, radix), here));
        }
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
    fn to_fixed_takes_digits_as_javascript_does() {
        assert_eq!(to_fixed_js(1.5, 0.0).as_deref(), Ok("2"));
        assert_eq!(to_fixed_js(1.5, 2.9).as_deref(), Ok("1.50"));
        assert_eq!(to_fixed_js(1.5, f64::NAN).as_deref(), Ok("2"));
        assert_eq!(to_fixed_js(1.5, -0.5).as_deref(), Ok("2"));
        assert_eq!(to_fixed_js(1.5, 100.0).map(|s| s.len()), Ok(102));
        let range = Err("toFixed() digits argument must be between 0 and 100".to_owned());
        assert_eq!(to_fixed_js(1.5, 101.0), range);
        assert_eq!(to_fixed_js(1.5, -1.0), range);
        assert_eq!(to_fixed_js(1.5, f64::INFINITY), range);
        assert_eq!(to_fixed_js(f64::NAN, 1e21), range);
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
