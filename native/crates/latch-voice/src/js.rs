//! The few JavaScript string semantics the text layer leans on.

use icu_normalizer::{ComposingNormalizerBorrowed, DecomposingNormalizerBorrowed};
use latch_value::jsstr::units;
pub use latch_value::number::is_js_space;
pub use latch_value::regexp::{Exec, RegExp};

/// A regular expression literal: compiled once, on first use.
#[macro_export]
macro_rules! re {
    ($pattern:expr, $flags:expr) => {{
        static RE: std::sync::LazyLock<$crate::js::RegExp> =
            std::sync::LazyLock::new(|| $crate::js::RegExp::new($pattern, $flags).expect("a valid pattern"));
        &*RE
    }};
}

/// `s.replace(re, (match, ...groups, offset, string) => …)`: `f` gets the match and the string.
pub fn replace_fn(re: &RegExp, s: &str, mut f: impl FnMut(&Exec, &[u16]) -> String) -> String {
    re.replace_with(s, |m, su| units(&f(m, su)))
}

/// Group `i` of a match, `undefined` as `None`.
pub fn group(m: &Exec, su: &[u16], i: usize) -> Option<String> {
    m.group(su, i)
}

/// `re.exec(s)?.[i]`.
pub fn exec_group(re: &RegExp, s: &str, i: usize) -> Option<String> {
    let su = units(s);
    re.exec(&su).and_then(|m| m.group(&su, i))
}

/// `s.normalize('NFC')`.
pub fn nfc(s: &str) -> String {
    ComposingNormalizerBorrowed::new_nfc().normalize(s).into_owned()
}

/// `s.normalize('NFD')`.
pub fn nfd(s: &str) -> String {
    DecomposingNormalizerBorrowed::new_nfd().normalize(s).into_owned()
}

/// `s.trim()`.
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `s.toLowerCase()`.
pub fn to_lower(s: &str) -> String {
    latch_value::jsstr::to_lower(s)
}

/// `s.split(re)` for a `re` of one character class repeated (`/[\s|]+/`): the pieces between runs
/// of characters `sep` takes.
pub fn split_runs(s: &str, sep: impl Fn(char) -> bool) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut in_run = false;
    for (i, c) in s.char_indices() {
        if sep(c) {
            if !in_run {
                out.push(&s[start..i]);
                in_run = true;
            }
            start = i + c.len_utf8();
        } else {
            in_run = false;
        }
    }
    out.push(&s[start..]);
    out
}

/// `s.split(/\s+/)`: the pieces between runs of JavaScript white space (an empty string gives one
/// empty piece, and white space at an end an empty piece there).
pub fn split_space(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut chars = s.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if is_js_space(c) {
            out.push(&s[start..i]);
            let mut end = i + c.len_utf8();
            while let Some(&(j, d)) = chars.peek() {
                if !is_js_space(d) {
                    break;
                }
                end = j + d.len_utf8();
                chars.next();
            }
            start = end;
        }
    }
    out.push(&s[start..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_as_javascript() {
        assert_eq!(split_space(""), vec![""]);
        assert_eq!(split_space("a  b\u{a0}c"), vec!["a", "b", "c"]);
        assert_eq!(split_space(" a "), vec!["", "a", ""]);
        assert_eq!(nfd("é"), "e\u{301}");
        assert_eq!(nfc("e\u{301}"), "é");
    }
}
