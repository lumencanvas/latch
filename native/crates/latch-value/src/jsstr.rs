//! JavaScript string operations, which count UTF-16 code units. Values hold Rust strings (UTF-8),
//! so a result that would split a surrogate pair holds U+FFFD there instead of a lone surrogate:
//! what `TextEncoder`, `fetch` and every other UTF-8 exit of a browser produce for one anyway.

use crate::number::is_js_space;

/// The string's UTF-16 code units.
pub fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// A string from UTF-16 code units; a lone surrogate becomes U+FFFD.
pub fn from_units(u: &[u16]) -> String {
    String::from_utf16_lossy(u)
}

/// `s.length`.
pub fn len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `ToIntegerOrInfinity(n)`, made a position in a string of `len` units, negatives from the end
/// (what `slice` does with its arguments).
pub fn relative_index(n: f64, len: usize) -> usize {
    let n = if n.is_nan() { 0.0 } else { n.trunc() };
    let l = len as f64;
    if n < 0.0 { (l + n).max(0.0) as usize } else { n.min(l) as usize }
}

/// `s.slice(start, end)`.
pub fn slice(s: &str, start: f64, end: Option<f64>) -> String {
    let u = units(s);
    let from = relative_index(start, u.len());
    let to = end.map_or(u.len(), |e| relative_index(e, u.len()));
    if from >= to { String::new() } else { from_units(&u[from..to]) }
}

/// `StringIndexOf`: the first index at or after `from` where `needle` occurs.
pub fn index_of_units(hay: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if needle.is_empty() {
        return (from <= hay.len()).then_some(from);
    }
    if needle.len() > hay.len() {
        return None;
    }
    (from..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle)
}

/// `s.indexOf(search)`, or `None` for -1.
pub fn index_of(s: &str, search: &str) -> Option<usize> {
    index_of_units(&units(s), &units(search), 0)
}

/// `s.split(separator, limit)` with a string separator; `limit` is `ToUint32(limit)` (`None`
/// when undefined).
pub fn split(s: &str, separator: &str, limit: Option<u32>) -> Vec<String> {
    let lim = limit.map_or(u32::MAX as usize, |l| l as usize);
    if lim == 0 {
        return Vec::new();
    }
    let su = units(s);
    let pu = units(separator);
    if pu.is_empty() {
        return su.iter().take(lim).map(|u| from_units(&[*u])).collect();
    }
    if su.is_empty() {
        return vec![String::new()];
    }
    let mut out = Vec::new();
    let mut p = 0;
    while let Some(q) = index_of_units(&su, &pu, p) {
        out.push(from_units(&su[p..q]));
        if out.len() >= lim {
            return out;
        }
        p = q + pu.len();
    }
    out.push(from_units(&su[p..]));
    out
}

/// `s.padStart(maxLength, fill)` / `padEnd`: `max_len` already an integer; the filler repeats and
/// is cut to fit in code units.
pub fn pad(s: &str, max_len: usize, fill: &str, at_start: bool) -> String {
    let su = units(s);
    let fu = units(fill);
    if max_len <= su.len() || fu.is_empty() {
        return s.to_owned();
    }
    let filler: Vec<u16> = fu.iter().copied().cycle().take(max_len - su.len()).collect();
    let mut out = Vec::with_capacity(max_len);
    if at_start {
        out.extend(&filler);
        out.extend(&su);
    } else {
        out.extend(&su);
        out.extend(&filler);
    }
    from_units(&out)
}

/// `s.trimStart()`.
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_js_space)
}

/// `s.trimEnd()`.
pub fn trim_end(s: &str) -> &str {
    s.trim_end_matches(is_js_space)
}

/// `s.toUpperCase()` (Unicode default case mapping, `ß` → `SS`).
pub fn to_upper(s: &str) -> String {
    s.to_uppercase()
}

/// `s.toLowerCase()` (Unicode default case mapping, final sigma included).
pub fn to_lower(s: &str) -> String {
    s.to_lowercase()
}

/// `Array.from(s).length`: code points.
pub fn code_points(s: &str) -> usize {
    s.chars().count()
}

/// `AdvanceStringIndex(S, index, unicode)`.
pub fn advance(s: &[u16], index: usize, unicode: bool) -> usize {
    if !unicode || index + 1 >= s.len() {
        return index + 1;
    }
    let (hi, lo) = (s[index], s[index + 1]);
    if (0xD800..0xDC00).contains(&hi) && (0xDC00..0xE000).contains(&lo) { index + 2 } else { index + 1 }
}

/// `new TextDecoder().decode(bytes)`: UTF-8, bad sequences replaced (each maximal bad run by one
/// U+FFFD, as both the Encoding standard and `from_utf8_lossy` do), a leading byte order mark
/// dropped.
pub fn text_decode(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    s.strip_prefix('\u{FEFF}').unwrap_or(&s).to_owned()
}
