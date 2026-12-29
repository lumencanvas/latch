//! `JSON.stringify` (no replacer) and `JSON.parse`.

use crate::number::number_to_string;
use crate::{Map, Value};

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
        Value::Bytes(b) => write_pretty(&bytes_object(b), gap, indent, out),
        Value::F32(f) => write_pretty(&f32_object(f), gap, indent, out),
        // A Blob's own properties: none.
        Value::Blob(_) => write_pretty(&Value::object(Map::new()), gap, indent, out),
        other => write(other, out),
    }
}

/// What `JSON.stringify` sees of a `Uint8Array`: `{"0": byte, …}`.
fn bytes_object(b: &[u8]) -> Value {
    Value::object(b.iter().enumerate().map(|(i, n)| (i.to_string(), Value::Num(f64::from(*n)))).collect())
}

/// What `JSON.stringify` sees of a `Float32Array`: `{"0": number, …}`.
fn f32_object(f: &[f32]) -> Value {
    Value::object(f.iter().enumerate().map(|(i, x)| (i.to_string(), Value::Num(f64::from(*x)))).collect())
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
        Value::Bytes(b) => return write(&bytes_object(b), out),
        Value::F32(f) => return write(&f32_object(f), out),
        Value::Blob(_) => return write(&Value::object(Map::new()), out),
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
            for (k, item) in map.iter() {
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
/// its first place and its last value). `Err` where JavaScript throws a SyntaxError, with V8's
/// message (`json-parser.cc`: which failure, its position in UTF-16 units, line and column, and
/// the context around an unexpected token). A lone surrogate escape (`"\ud800"`) becomes U+FFFD:
/// a Rust string can't hold one.
pub fn parse(text: &str) -> Result<Value, String> {
    let mut p = Parser { b: text.as_bytes(), s: text, i: 0 };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    if p.i != p.b.len() {
        return p.at("Unexpected non-whitespace character after JSON");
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

/// V8's `kMaxContextCharacters` and `kMinOriginalSourceLengthForContext`.
const CONTEXT: usize = 10;
const MIN_LENGTH_FOR_CONTEXT: usize = CONTEXT * 2 + 1;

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

    /// The cursor's position in UTF-16 units.
    fn position(&self) -> usize {
        self.s[..self.i].encode_utf16().count()
    }

    /// `CalculateFileLocation`: `\r`, `\n` and `\r\n` end lines; the column counts UTF-16 units.
    fn line_column(&self) -> (usize, usize) {
        let (mut line, mut last_break) = (1, 0);
        let mut k = 0;
        while k < self.i {
            if self.b[k] == b'\r' && k + 1 < self.i && self.b[k + 1] == b'\n' {
                k += 1;
            }
            if matches!(self.b[k], b'\r' | b'\n') {
                line += 1;
                last_break = k + 1;
            }
            k += 1;
        }
        (line, 1 + self.s[last_break..self.i].encode_utf16().count())
    }

    /// A failure with its own message, at the cursor.
    fn specific<T>(&self, what: &str) -> Result<T, String> {
        self.at(&format!("{what} in JSON"))
    }

    /// `"<what> at position N (line L column C)"`.
    fn at<T>(&self, what: &str) -> Result<T, String> {
        let (line, column) = self.line_column();
        Err(format!("{what} at position {} (line {line} column {column})", self.position()))
    }

    /// `ReportUnexpectedToken` without a message of its own: the end of input, a number or a
    /// string where none can be, or a token quoted with the text around it.
    fn unexpected<T>(&self) -> Result<T, String> {
        let Some(c) = self.s[self.i..].chars().next() else { return Err("Unexpected end of JSON input".to_owned()) };
        match c {
            '-' | '0'..='9' => return self.specific("Unexpected number"),
            '"' => return self.specific("Unexpected string"),
            _ => {}
        }
        if matches!(self.s, "[object Object]" | "undefined" | "Infinity" | "NaN") {
            return Err(format!("\"{}\" is not valid JSON", self.s));
        }
        // The token is the one UTF-16 unit at the cursor (half of an emoji shows as U+FFFD).
        let token = if c.len_utf16() == 2 { '\u{FFFD}' } else { c };
        let units: Vec<u16> = self.s.encode_utf16().collect();
        let (len, pos) = (units.len(), self.position());
        let text = |a: usize, b: usize| String::from_utf16_lossy(&units[a..b.min(len)]);
        Err(if len < MIN_LENGTH_FOR_CONTEXT {
            format!("Unexpected token '{token}', \"{}\" is not valid JSON", self.s)
        } else if pos < CONTEXT {
            format!("Unexpected token '{token}', \"{}\"... is not valid JSON", text(0, pos + CONTEXT))
        } else if pos < len - CONTEXT {
            format!("Unexpected token '{token}', ...\"{}\"... is not valid JSON", text(pos - CONTEXT, pos + CONTEXT))
        } else {
            format!("Unexpected token '{token}', ...\"{}\" is not valid JSON", text(pos - CONTEXT, len))
        })
    }

    /// `ScanLiteral`: the first letter matched already; a mismatch is unexpected where it is.
    fn literal(&mut self, word: &str, v: Value) -> Result<Value, String> {
        for &w in &word.as_bytes()[1..] {
            self.i += 1;
            if self.b.get(self.i) != Some(&w) {
                return self.unexpected();
            }
        }
        self.i += 1;
        Ok(v)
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
            _ => self.unexpected(),
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.b.len() && self.b[self.i].is_ascii_digit() {
            self.i += 1;
        }
        self.i - start
    }

    fn is_digit(&self) -> bool {
        self.b.get(self.i).is_some_and(u8::is_ascii_digit)
    }

    fn number(&mut self) -> Result<Value, String> {
        let start = self.i;
        if self.b[self.i] == b'-' {
            self.i += 1;
            if !self.is_digit() {
                return self.specific("No number after minus sign");
            }
        }
        if self.b[self.i] == b'0' {
            self.i += 1;
            // A leading zero followed by a digit.
            if self.is_digit() {
                return self.unexpected();
            }
        } else {
            self.digits();
        }
        if self.b.get(self.i) == Some(&b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return self.specific("Unterminated fractional number");
            }
        }
        if matches!(self.b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return self.specific("Exponent part is missing a number");
            }
        }
        // Rust's parser is correctly rounded, keeps -0 and overflows to ±Infinity, as V8 does.
        Ok(Value::Num(self.s[start..self.i].parse().expect("validated JSON number")))
    }

    /// `ScanUnicodeCharacter`: four hex digits after `\u`; the first that isn't one (or the end)
    /// is a bad escape, where it is.
    fn hex4(&mut self) -> Result<u16, String> {
        let mut value = 0u16;
        for _ in 0..4 {
            self.i += 1;
            match self.b.get(self.i).and_then(|c| (*c as char).to_digit(16)) {
                Some(d) => value = value * 16 + d as u16,
                None => return self.specific("Bad Unicode escape"),
            }
        }
        Ok(value)
    }

    fn string(&mut self) -> Result<String, String> {
        self.i += 1; // the opening quote
        let mut units: Vec<u16> = Vec::new();
        loop {
            let start = self.i;
            while self.i < self.b.len() && !matches!(self.b[self.i], b'"' | b'\\') && self.b[self.i] >= 0x20 {
                self.i += 1;
            }
            units.extend(self.s[start..self.i].encode_utf16());
            match self.b.get(self.i) {
                None => return self.specific("Unterminated string"),
                Some(b'"') => {
                    self.i += 1;
                    return Ok(String::from_utf16_lossy(&units));
                }
                Some(b'\\') => {
                    self.i += 1;
                    let Some(c) = self.s[self.i..].chars().next() else { return self.unexpected() };
                    if u32::from(c) > 0xFF {
                        return self.unexpected();
                    }
                    let unit = match c {
                        '"' => '"' as u16,
                        '\\' => '\\' as u16,
                        '/' => '/' as u16,
                        'b' => 0x08,
                        'f' => 0x0C,
                        'n' => 0x0A,
                        'r' => 0x0D,
                        't' => 0x09,
                        'u' => self.hex4()?,
                        _ => return self.specific("Bad escaped character"),
                    };
                    units.push(unit);
                    self.i += 1;
                }
                // A raw control character.
                Some(_) => return self.specific("Bad control character in string literal"),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, String> {
        self.i += 1;
        let mut items = Vec::new();
        self.ws();
        if self.b.get(self.i) == Some(&b']') {
            self.i += 1;
            return Ok(Value::array(items));
        }
        loop {
            self.ws();
            items.push(self.value(depth + 1)?);
            self.ws();
            match self.b.get(self.i) {
                Some(b',') => self.i += 1,
                Some(b']') => {
                    self.i += 1;
                    return Ok(Value::array(items));
                }
                _ => return self.specific("Expected ',' or ']' after array element"),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, String> {
        self.i += 1;
        let mut map = crate::Map::new();
        self.ws();
        match self.b.get(self.i) {
            Some(b'}') => {
                self.i += 1;
                return Ok(Value::object(map));
            }
            Some(b'"') => {}
            _ => return self.specific("Expected property name or '}'"),
        }
        loop {
            let key = self.string()?;
            self.ws();
            if self.b.get(self.i) != Some(&b':') {
                return self.specific("Expected ':' after property name");
            }
            self.i += 1;
            self.ws();
            let v = self.value(depth + 1)?;
            crate::object::set(&mut map, key, v);
            self.ws();
            match self.b.get(self.i) {
                Some(b',') => {
                    self.i += 1;
                    self.ws();
                    if self.b.get(self.i) != Some(&b'"') {
                        return self.specific("Expected double-quoted property name");
                    }
                }
                Some(b'}') => {
                    self.i += 1;
                    return Ok(Value::object(map));
                }
                _ => return self.specific("Expected ',' or '}' after property value"),
            }
        }
    }
}
