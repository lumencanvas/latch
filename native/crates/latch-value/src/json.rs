//! `JSON.stringify` (no replacer) and `JSON.parse`.

use crate::Value;
use crate::number::number_to_string;

/// `JSON.stringify(v)`. `None` where JavaScript returns `undefined` (top-level `undefined`, and
/// values it can't represent here).
pub fn stringify(v: &Value) -> Option<String> {
    let mut out = String::new();
    write(v, &mut out).then_some(out)
}

/// `JSON.stringify(v, null, space)`: with a gap of `space` spaces (at most 10), each member on its
/// own line, indented one gap per level, and `": "` after keys. Empty arrays and objects stay
/// `[]` and `{}`.
pub fn stringify_with_space(v: &Value, space: usize) -> Option<String> {
    let gap = " ".repeat(space.min(10));
    if gap.is_empty() {
        return stringify(v);
    }
    let mut out = String::new();
    write_pretty(v, &gap, "", &mut out).then_some(out)
}

fn write_pretty(v: &Value, gap: &str, indent: &str, out: &mut String) -> bool {
    let inner = format!("{indent}{gap}");
    match v {
        Value::Array(items) if !items.is_empty() => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                out.push_str(if i > 0 { ",\n" } else { "\n" });
                out.push_str(&inner);
                if !write_pretty(item, gap, &inner, out) {
                    out.push_str("null");
                }
            }
            out.push('\n');
            out.push_str(indent);
            out.push(']');
            true
        }
        Value::Object(map) => {
            let members: Vec<_> =
                map.iter().filter(|(_, item)| !matches!(item, Value::Undefined | Value::Opaque(_))).collect();
            if members.is_empty() {
                out.push_str("{}");
                return true;
            }
            out.push('{');
            for (i, (k, item)) in members.into_iter().enumerate() {
                out.push_str(if i > 0 { ",\n" } else { "\n" });
                out.push_str(&inner);
                quote(k, out);
                out.push_str(": ");
                write_pretty(item, gap, &inner, out);
            }
            out.push('\n');
            out.push_str(indent);
            out.push('}');
            true
        }
        other => write(other, out),
    }
}

fn write(v: &Value, out: &mut String) -> bool {
    match v {
        Value::Undefined | Value::Opaque(_) => return false,
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) => {
            if n.is_finite() {
                out.push_str(&number_to_string(*n));
            } else {
                out.push_str("null");
            }
        }
        Value::Str(s) => quote(s, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if !write(item, out) {
                    out.push_str("null");
                }
            }
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            let mut first = true;
            for (k, item) in map {
                if matches!(item, Value::Undefined | Value::Opaque(_)) {
                    continue;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                quote(k, out);
                out.push(':');
                write(item, out);
            }
            out.push('}');
        }
    }
    true
}

/// `QuoteJSONString`: the short escapes, `\u00xx` (lowercase) for other control characters,
/// everything else (U+2028 included) as is.
pub fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// `JSON.parse(text)`. Numbers parse as JavaScript does (`-0` keeps its sign, `1e400` is
/// Infinity); objects take V8's key order (array-index keys first, ascending; a repeated key keeps
/// its first place and its last value). `Err` where JavaScript throws a SyntaxError. A lone
/// surrogate escape (`"\ud800"`) becomes U+FFFD: a Rust string can't hold one.
pub fn parse(text: &str) -> Result<Value, String> {
    let mut p = Parser { b: text.as_bytes(), s: text, i: 0 };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    if p.i != p.b.len() {
        return Err(format!("Unexpected non-whitespace character after JSON at position {}", p.i));
    }
    Ok(v)
}

/// `JSON.parse(String(v))`: what JavaScript does with a non-string argument.
pub fn parse_value(v: &Value) -> Result<Value, String> {
    match v {
        Value::Str(s) => parse(s),
        other => parse(&crate::number::to_js_string(other)),
    }
}

/// Deeper than this is refused rather than risking the stack (V8 manages ~10k levels).
const MAX_PARSE_DEPTH: usize = 2048;

struct Parser<'a> {
    b: &'a [u8],
    s: &'a str,
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn err<T>(&self) -> Result<T, String> {
        Err(if self.i >= self.b.len() {
            "Unexpected end of JSON input".to_owned()
        } else {
            format!("Unexpected token in JSON at position {}", self.i)
        })
    }

    fn literal(&mut self, word: &str, v: Value) -> Result<Value, String> {
        if self.s[self.i..].starts_with(word) {
            self.i += word.len();
            Ok(v)
        } else {
            self.err()
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, String> {
        if depth > MAX_PARSE_DEPTH {
            return Err("JSON nested too deeply".into());
        }
        match self.b.get(self.i) {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Value::Str),
            Some(b't') => self.literal("true", Value::Bool(true)),
            Some(b'f') => self.literal("false", Value::Bool(false)),
            Some(b'n') => self.literal("null", Value::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => self.err(),
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.b.len() && self.b[self.i].is_ascii_digit() {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Result<Value, String> {
        let start = self.i;
        if self.b[self.i] == b'-' {
            self.i += 1;
        }
        match self.b.get(self.i) {
            Some(b'0') => self.i += 1,
            Some(b'1'..=b'9') => {
                self.digits();
            }
            _ => return self.err(),
        }
        if self.b.get(self.i) == Some(&b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return self.err();
            }
        }
        if matches!(self.b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return self.err();
            }
        }
        // Rust's parser is correctly rounded, keeps -0 and overflows to ±Infinity, as V8 does.
        Ok(Value::Num(self.s[start..self.i].parse().expect("validated JSON number")))
    }

    fn hex4(&mut self) -> Result<u16, String> {
        let h = self.s.get(self.i..self.i + 4).filter(|h| h.bytes().all(|c| c.is_ascii_hexdigit()));
        match h {
            Some(h) => {
                self.i += 4;
                Ok(u16::from_str_radix(h, 16).expect("hex digits"))
            }
            None => self.err(),
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.i += 1; // the opening quote
        let mut out = String::new();
        loop {
            let start = self.i;
            while self.i < self.b.len() && !matches!(self.b[self.i], b'"' | b'\\') && self.b[self.i] >= 0x20 {
                self.i += 1;
            }
            out.push_str(&self.s[start..self.i]);
            match self.b.get(self.i) {
                Some(b'"') => {
                    self.i += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.i += 1;
                    let Some(&c) = self.b.get(self.i) else { return self.err() };
                    self.i += 1;
                    match c {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let hi = self.hex4()?;
                            if (0xD800..0xDC00).contains(&hi) && self.s[self.i..].starts_with("\\u") {
                                let save = self.i;
                                self.i += 2;
                                let lo = self.hex4()?;
                                if (0xDC00..0xE000).contains(&lo) {
                                    let cp = 0x10000 + ((u32::from(hi) - 0xD800) << 10) + (u32::from(lo) - 0xDC00);
                                    out.push(char::from_u32(cp).expect("surrogate pair"));
                                    continue;
                                }
                                self.i = save;
                            }
                            out.push(char::from_u32(u32::from(hi)).unwrap_or('\u{FFFD}'));
                        }
                        _ => {
                            self.i -= 1;
                            return self.err();
                        }
                    }
                }
                _ => return self.err(), // end of input, or a raw control character
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, String> {
        self.i += 1;
        let mut items = Vec::new();
        self.ws();
        if self.b.get(self.i) == Some(&b']') {
            self.i += 1;
            return Ok(Value::Array(items));
        }
        loop {
            self.ws();
            items.push(self.value(depth + 1)?);
            self.ws();
            match self.b.get(self.i) {
                Some(b',') => self.i += 1,
                Some(b']') => {
                    self.i += 1;
                    return Ok(Value::Array(items));
                }
                _ => return self.err(),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, String> {
        self.i += 1;
        let mut map = crate::Map::new();
        self.ws();
        if self.b.get(self.i) == Some(&b'}') {
            self.i += 1;
            return Ok(Value::Object(map));
        }
        loop {
            self.ws();
            if self.b.get(self.i) != Some(&b'"') {
                return self.err();
            }
            let key = self.string()?;
            self.ws();
            if self.b.get(self.i) != Some(&b':') {
                return self.err();
            }
            self.i += 1;
            self.ws();
            let v = self.value(depth + 1)?;
            crate::object::set(&mut map, key, v);
            self.ws();
            match self.b.get(self.i) {
                Some(b',') => self.i += 1,
                Some(b'}') => {
                    self.i += 1;
                    return Ok(Value::Object(map));
                }
                _ => return self.err(),
            }
        }
    }
}
