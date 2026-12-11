pub mod string_case;
pub mod string_concat;
pub mod string_contains;
pub mod string_length;
pub mod string_match;
pub mod string_pad;
pub mod string_replace;
pub mod string_slice;
pub mod string_split;
pub mod string_starts_ends;
pub mod string_template;
pub mod string_trim;

use latch_value::Value;
use latch_value::json::stringify;
use latch_value::number::to_js_string;
use latch_value::regexp::RegExp;

/// `registry/string/strHelpers.ts` `toStr`: `''` for null and undefined, numbers and booleans as
/// `String(v)`, anything else as JSON.
pub fn to_str(v: &Value) -> String {
    match v {
        Value::Undefined | Value::Null => String::new(),
        Value::Str(s) => s.clone(),
        Value::Num(_) | Value::Bool(_) => to_js_string(v),
        other => stringify(other).unwrap_or_else(|| to_js_string(other)),
    }
}

/// `unescapeSeparator`: `\n`, `\t`, `\r` and `\\` in a typed separator.
pub fn unescape_separator(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(&n) = chars.peek() {
                let mapped = match n {
                    'n' => Some('\n'),
                    't' => Some('\t'),
                    'r' => Some('\r'),
                    '\\' => Some('\\'),
                    _ => None,
                };
                if let Some(m) = mapped {
                    out.push(m);
                    chars.next();
                    continue;
                }
            }
        }
        out.push(c);
    }
    out
}

/// `cachedRegExp`: a node's compiled pattern, remade when the pattern or flags change.
#[derive(Default)]
pub struct RegexCache(Option<(String, String, Result<RegExp, String>)>);

impl RegexCache {
    pub fn get(&mut self, pattern: &str, flags: &str) -> Result<&RegExp, &str> {
        let fresh = !matches!(&self.0, Some((p, f, _)) if p == pattern && f == flags);
        if fresh {
            self.0 = Some((pattern.to_owned(), flags.to_owned(), RegExp::new(pattern, flags)));
        }
        match &self.0.as_ref().expect("set above").2 {
            Ok(re) => Ok(re),
            Err(e) => Err(e.as_str()),
        }
    }
}
