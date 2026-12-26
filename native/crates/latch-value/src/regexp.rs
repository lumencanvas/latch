//! JavaScript regular expressions: `new RegExp(pattern, flags)`, `exec`, and the `replace` and
//! `split` algorithms of `RegExp.prototype[@@replace]` / `[@@split]`, on the `regress` engine
//! (ECMAScript syntax and semantics) matching UTF-16 code units as V8 does.

use crate::jsstr::{advance, from_units, units};

pub struct RegExp {
    re: regress::Regex,
    pub global: bool,
    pub sticky: bool,
    /// `u` or `v`: matching by code point.
    pub unicode: bool,
}

/// One match, in UTF-16 code units.
pub struct Exec {
    pub start: usize,
    pub end: usize,
    /// Groups 1…n; `None` where a group didn't take part.
    pub captures: Vec<Option<(usize, usize)>>,
    /// Named groups (empty when the pattern has none).
    pub named: Vec<(String, Option<(usize, usize)>)>,
}

impl Exec {
    /// Group `i` (0 is the whole match) as text.
    pub fn group(&self, s: &[u16], i: usize) -> Option<String> {
        if i == 0 {
            return Some(from_units(&s[self.start..self.end]));
        }
        self.captures.get(i - 1).copied().flatten().map(|(a, b)| from_units(&s[a..b]))
    }
}

impl RegExp {
    /// `new RegExp(pattern, flags)`: `Err` where it throws (an unknown or repeated flag, `u` with
    /// `v`, or a pattern the grammar rejects).
    pub fn new(pattern: &str, flags: &str) -> Result<RegExp, String> {
        let mut seen = String::new();
        for c in flags.chars() {
            if !"dgimsuvy".contains(c) || seen.contains(c) {
                return Err(format!("Invalid flags supplied to RegExp constructor '{flags}'"));
            }
            seen.push(c);
        }
        if seen.contains('u') && seen.contains('v') {
            return Err(format!("Invalid flags supplied to RegExp constructor '{flags}'"));
        }
        // d (indices) changes nothing here; g and y are how the callers search.
        let engine: String = seen.chars().filter(|c| "imsuv".contains(*c)).collect();
        let invalid = |e: regress::Error| format!("Invalid regular expression: /{pattern}/{flags}: {e}");
        // regress lets Annex B syntax (a lone `{`, `\c`, `\8`) through in v mode, which V8
        // rejects there as under u. Outside a class or a `\p{…}`, v's grammar is u's: check it so.
        if seen.contains('v') && !pattern.contains('[') && !pattern.contains("\\p") && !pattern.contains("\\P") {
            let strict: String = engine.replace('v', "u");
            regress::Regex::with_flags(pattern, strict.as_str()).map_err(invalid)?;
        }
        let re = regress::Regex::with_flags(pattern, engine.as_str()).map_err(invalid)?;
        Ok(RegExp {
            re,
            global: seen.contains('g'),
            sticky: seen.contains('y'),
            unicode: seen.contains('u') || seen.contains('v'),
        })
    }

    /// The first match at or after `last_index` (exactly at it when sticky).
    pub fn exec_at(&self, s: &[u16], last_index: usize) -> Option<Exec> {
        if last_index > s.len() {
            return None;
        }
        // Without u/v JavaScript matches code units (UCS-2); with them, code points.
        let m = if self.unicode {
            self.re.find_from_utf16(s, last_index).next()?
        } else {
            self.re.find_from_ucs2(s, last_index).next()?
        };
        if self.sticky && m.start() != last_index {
            return None;
        }
        let span = |r: &Option<regress::Range>| r.as_ref().map(|r| (r.start, r.end));
        Some(Exec {
            start: m.start(),
            end: m.end(),
            captures: m.captures.iter().map(span).collect(),
            named: m.named_groups().map(|(n, r)| (n.to_owned(), span(&r))).collect(),
        })
    }

    /// `re.exec(s)` on a fresh regex (`lastIndex` 0).
    pub fn exec(&self, s: &[u16]) -> Option<Exec> {
        self.exec_at(s, 0)
    }

    /// `re.test(s)` on a fresh regex.
    pub fn test(&self, s: &str) -> bool {
        self.exec(&units(s)).is_some()
    }

    /// `s.replace(re, replacement)` with a string replacement (`$1`, `$&` and so on apply).
    pub fn replace(&self, s: &str, replacement: &str) -> String {
        let template = units(replacement);
        self.replace_with(s, |m, su| get_substitution(su, m, &template))
    }

    /// `s.replace(re, fn)`: `f` gets each match and the whole string, and returns the
    /// replacement's code units.
    pub fn replace_with(&self, s: &str, mut f: impl FnMut(&Exec, &[u16]) -> Vec<u16>) -> String {
        let su = units(s);
        let mut results = Vec::new();
        if self.global {
            let mut last = 0;
            while let Some(m) = self.exec_at(&su, last) {
                last = if m.end == m.start { advance(&su, m.end, self.unicode) } else { m.end };
                results.push(m);
            }
        } else if let Some(m) = self.exec_at(&su, 0) {
            results.push(m);
        }
        let mut acc: Vec<u16> = Vec::with_capacity(su.len());
        let mut next = 0;
        for m in &results {
            let replacement = f(m, &su);
            if m.start >= next {
                acc.extend(&su[next..m.start]);
                acc.extend(replacement);
                next = m.end;
            }
        }
        if next < su.len() {
            acc.extend(&su[next..]);
        }
        from_units(&acc)
    }

    /// `s.split(re, limit)` (`[@@split]`): pieces between matches, with each match's groups in
    /// between (`None` for a group that didn't take part). `limit` is `ToUint32(limit)`.
    pub fn split(&self, s: &str, limit: Option<u32>) -> Vec<Option<String>> {
        let lim = limit.map_or(u32::MAX as usize, |l| l as usize);
        if lim == 0 {
            return Vec::new();
        }
        let su = units(s);
        // The splitter is the same pattern made sticky.
        let at = |q: usize| self.exec_at(&su, q).filter(|m| m.start == q);
        if su.is_empty() {
            return if at(0).is_some() { Vec::new() } else { vec![Some(String::new())] };
        }
        let mut out = Vec::new();
        let (mut p, mut q) = (0, 0);
        while q < su.len() {
            match at(q) {
                None => q = advance(&su, q, self.unicode),
                Some(m) => {
                    let e = m.end.min(su.len());
                    if e == p {
                        q = advance(&su, q, self.unicode);
                    } else {
                        out.push(Some(from_units(&su[p..q])));
                        if out.len() == lim {
                            return out;
                        }
                        p = e;
                        for c in &m.captures {
                            out.push(c.map(|(a, b)| from_units(&su[a..b])));
                            if out.len() == lim {
                                return out;
                            }
                        }
                        q = p;
                    }
                }
            }
        }
        out.push(Some(from_units(&su[p..])));
        out
    }
}

/// `GetSubstitution`: a replacement template's `$$`, `$&`, `` $` ``, `$'`, `$n`/`$nn` and
/// `$<name>`, as code units.
pub fn get_substitution(s: &[u16], m: &Exec, template: &[u16]) -> Vec<u16> {
    const D: u16 = b'$' as u16;
    let digit = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u).then(|| usize::from(u - b'0' as u16));
    let mut out = Vec::new();
    let mut i = 0;
    let groups = m.captures.len();
    while i < template.len() {
        let c = template[i];
        if c != D || i + 1 >= template.len() {
            out.push(c);
            i += 1;
            continue;
        }
        let n = template[i + 1];
        match n {
            _ if n == D => {
                out.push(D);
                i += 2;
            }
            _ if n == u16::from(b'&') => {
                out.extend(&s[m.start..m.end]);
                i += 2;
            }
            _ if n == u16::from(b'`') => {
                out.extend(&s[..m.start]);
                i += 2;
            }
            _ if n == u16::from(b'\'') => {
                out.extend(&s[m.end.min(s.len())..]);
                i += 2;
            }
            _ if digit(n).is_some() => {
                let d1 = digit(n).expect("digit");
                let d2 = template.get(i + 2).copied().and_then(digit);
                let (mut count, mut index) = match d2 {
                    Some(d2) => (2, d1 * 10 + d2),
                    None => (1, d1),
                };
                // A two-digit reference past the last group is one digit and a literal digit.
                if index > groups && count == 2 {
                    count = 1;
                    index = d1;
                }
                if (1..=groups).contains(&index) {
                    if let Some((a, b)) = m.captures[index - 1] {
                        out.extend(&s[a..b]);
                    }
                } else {
                    out.extend(&template[i..i + 1 + count]);
                }
                i += 1 + count;
            }
            _ if n == u16::from(b'<') => {
                let close = template[i + 2..].iter().position(|u| *u == u16::from(b'>'));
                match (m.named.is_empty(), close) {
                    (false, Some(k)) => {
                        let name = from_units(&template[i + 2..i + 2 + k]);
                        if let Some((a, b)) = m.named.iter().find(|(n, _)| *n == name).and_then(|(_, r)| *r) {
                            out.extend(&s[a..b]);
                        }
                        i += 2 + k + 1;
                    }
                    _ => {
                        out.extend(&template[i..i + 2]);
                        i += 2;
                    }
                }
            }
            _ => {
                out.push(D);
                i += 1;
            }
        }
    }
    out
}
