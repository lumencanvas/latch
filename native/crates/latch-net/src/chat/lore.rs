//! `@hackbuild/character` 0.1.5's pure helpers (dist/macros.js and dist/lore-regex.js): the
//! {{char}}/{{user}} macros and lorebook matching, with regex keys on the library's linear time
//! matcher. Cards come from strangers, and a pattern such as `(a+)+$` makes a backtracking engine
//! run for minutes on a short chat; this one compiles the pattern to a Thompson NFA and runs it as
//! a Pike VM, as the library does, and refuses what it refuses (backreferences, lookaround, the v
//! flag): such a key matches nothing.
//!
//! Each character rule (a class, `\w`, a case insensitive literal) is tested by the JavaScript
//! engine on that one character, as the library tests it on the browser's: here `regress`.

use latch_value::jsstr::{from_units, units};
use latch_value::number::to_number;
use latch_value::regexp::RegExp;
use latch_value::{Map, Value};
use std::rc::Rc;

/// `fillMacros(text, names)`: {{char}} and {{user}} (any case, spaces inside the braces) and the
/// older `<BOT>` and `<USER>`.
pub fn fill_macros(text: &str, char_name: &str, user: &str) -> String {
    let re = RegExp::new(r"\{\{\s*(char|user)\s*\}\}|<(BOT|USER)>", "gi").expect("a valid pattern");
    re.replace_with(text, |m, s| {
        let k = m.group(s, 1).or_else(|| m.group(s, 2)).unwrap_or_default().to_lowercase();
        units(if k == "user" { user } else { char_name })
    })
}

/// `escapeRe`.
pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if ".*+?^${}()|[]\\".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// A lorebook entry as `cleanBook` leaves it: text keys and content, the rest as the card has it.
pub struct Entry {
    pub keys: Vec<String>,
    pub secondary_keys: Vec<String>,
    pub content: String,
    /// The entry's other fields.
    pub rest: Map,
}

impl Entry {
    fn field(&self, k: &str) -> &Value {
        self.rest.get(k).unwrap_or(&Value::Undefined)
    }
}

enum Key {
    Plain(RegExp),
    Lore(Lore),
}

impl Key {
    fn test(&self, text: &str, u: &[u16]) -> bool {
        match self {
            Key::Plain(re) => re.exec(u).is_some(),
            Key::Lore(l) => l.test(text),
        }
    }
}

/// `keyMatcher(key, e)`: `None` for a key that matches nothing (empty, or a regex the matcher
/// can't run).
fn key_matcher(key: &str, e: &Entry) -> Option<Key> {
    let flags = if e.field("case_sensitive").truthy() { "" } else { "i" };
    if e.field("use_regex").truthy() {
        // `/^\/(.+)\/([a-z]*)$/s`: the last slash ends the source (`.+` is greedy).
        let u = units(key);
        let delimited = (u.len() >= 2 && u[0] == b'/' as u16).then(|| {
            let flag_start = u.iter().rposition(|&c| !(b'a' as u16..=b'z' as u16).contains(&c))?;
            (flag_start >= 2 && u[flag_start] == b'/' as u16).then_some(flag_start)
        });
        return match delimited.flatten() {
            Some(slash) => {
                // `[...new Set(m[2] + flags)].join("")`.
                let mut f = String::new();
                for c in from_units(&u[slash + 1..]).chars().chain(flags.chars()) {
                    if !f.contains(c) {
                        f.push(c);
                    }
                }
                compile_lore(&u[1..slash], &f).map(Key::Lore)
            }
            None => compile_lore(&u, flags).map(Key::Lore),
        };
    }
    let k = latch_value::number::js_trim(key);
    if k.is_empty() {
        return None;
    }
    Some(Key::Plain(RegExp::new(&escape(k), flags).expect("an escaped literal")))
}

/// `anyKey(keys, text, e)`.
fn any_key(keys: &[String], text: &str, u: &[u16], e: &Entry) -> bool {
    keys.iter().any(|k| key_matcher(k, e).is_some_and(|m| m.test(text, u)))
}

/// `activeLore(book, text, { budgetChars })`: the enabled entries that are constant or whose keys
/// appear (and for selective ones a secondary key too), by insertion order then priority (highest
/// first), as many as fit in `budget` characters.
pub fn active_lore<'e>(entries: &'e [Entry], text: &str, budget: f64) -> Vec<&'e Entry> {
    let u = units(text);
    let mut hits: Vec<&Entry> = entries
        .iter()
        .filter(|e| {
            if matches!(e.field("enabled"), Value::Bool(false)) {
                return false;
            }
            if e.field("constant").truthy() {
                return true;
            }
            if !any_key(&e.keys, text, &u, e) {
                return false;
            }
            !e.field("selective").truthy() || e.secondary_keys.is_empty() || any_key(&e.secondary_keys, text, &u, e)
        })
        .collect();
    // `a.insertion_order - b.insertion_order || (b.priority ?? 0) - (a.priority ?? 0)`; a NaN
    // difference counts as equal (sort's comparator result is ToNumber'd, NaN read as +0).
    let num = |v: &Value| to_number(v);
    let priority = |e: &Entry| match e.field("priority") {
        Value::Undefined | Value::Null => 0.0,
        v => num(v),
    };
    hits.sort_by(|a, b| {
        let d = num(a.field("insertion_order")) - num(b.field("insertion_order"));
        let d = if d != 0.0 && !d.is_nan() { d } else { priority(b) - priority(a) };
        if d.is_nan() { std::cmp::Ordering::Equal } else { d.partial_cmp(&0.0).unwrap() }
    });
    let mut out = Vec::new();
    let mut used = 0.0;
    for e in hits {
        let n = latch_value::jsstr::len(&e.content) as f64;
        if used + n > budget {
            break;
        }
        used += n;
        out.push(e);
    }
    out
}

/// The most NFA states a key may compile to; larger keys match nothing. Lorebook keys need tens.
const MAX_STATES: usize = 1000;
/// The most compile steps; a repeat around an empty group costs steps but no states.
const MAX_STEPS: usize = 50 * MAX_STATES;

/// What the matcher doesn't run (its `Unsupported`), or a pattern the engine rejects.
struct Unsupported;

type Res<T> = Result<T, Unsupported>;

const fn is_word(c: i64) -> bool {
    matches!(c, 48..=57 | 65..=90 | 97..=122 | 95)
}
/// With u and i together the word characters also take the two that case fold into them: long s
/// and the Kelvin sign.
const fn is_word_ui(c: i64) -> bool {
    is_word(c) || c == 0x17f || c == 0x212a
}
const fn is_digit(c: Option<u16>) -> bool {
    matches!(c, Some(48..=57))
}
const fn is_line(c: i64) -> bool {
    matches!(c, 10 | 13 | 8232 | 8233)
}

/// One character tested on the engine: `^(?:frag)$` with i and u as the key has them.
struct NativeChar {
    re: RegExp,
    unicode: bool,
}

impl NativeChar {
    fn new(frag: &[u16], ci: bool, unicode: bool) -> Res<NativeChar> {
        let mut src = units("^(?:");
        src.extend_from_slice(frag);
        src.extend(units(")$"));
        let flags = format!("{}{}", if ci { "i" } else { "" }, if unicode { "u" } else { "" });
        // The source as a Rust string: a lone surrogate in it would be U+FFFD, so it is refused.
        let s = String::from_utf16(&src).map_err(|_| Unsupported)?;
        Ok(NativeChar { re: RegExp::new(&s, &flags).map_err(|_| Unsupported)?, unicode })
    }

    fn test(&self, c: u32) -> bool {
        let mut buf = [0u16; 2];
        let s: &[u16] = if self.unicode && c > 0xffff {
            char::from_u32(c).map_or(&[], |ch| ch.encode_utf16(&mut buf))
        } else {
            buf[0] = c as u16;
            &buf[..1]
        };
        self.re.exec(s).is_some()
    }
}

#[derive(Clone)]
enum Pred {
    Is(u32),
    Any,
    NotLine,
    Never,
    /// Shared by a repeat's copies, as the library's closure is.
    Native(Rc<NativeChar>),
}

impl Pred {
    fn test(&self, c: u32) -> bool {
        match self {
            Pred::Is(x) => c == *x,
            Pred::Any => true,
            Pred::NotLine => !is_line(c as i64),
            Pred::Never => false,
            Pred::Native(n) => n.test(c),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Assert {
    Bol,
    Eol,
    Wb,
    Nwb,
}

enum Node {
    Empty,
    Char(Pred),
    Assert(Assert),
    Cat(Vec<Node>),
    Alt(Vec<Node>),
    Rep { n: Box<Node>, min: f64, max: f64 },
}

impl Node {
    fn is_assert(&self) -> bool {
        matches!(self, Node::Assert(_))
    }
}

/// A class item from `escItem`: a code point, or a set (`\d` and its kin in a class).
enum Item {
    Cp(u32),
    Set,
}

struct Parser<'s> {
    src: &'s [u16],
    ci: bool,
    dot_all: bool,
    unicode: bool,
    i: usize,
}

fn hex_digits(s: &[u16], at: usize, min: usize, max: usize) -> Option<(u32, usize)> {
    let mut n = 0u32;
    let mut k = 0;
    while k < max {
        let Some(d) = s.get(at + k).and_then(|&c| char::from_u32(c as u32)).and_then(|c| c.to_digit(16)) else { break };
        n = n * 16 + d;
        k += 1;
    }
    (k >= min).then_some((n, k))
}

impl Parser<'_> {
    fn peek(&self) -> Option<u16> {
        self.src.get(self.i).copied()
    }
    fn at(&self, k: usize) -> Option<u16> {
        self.src.get(k).copied()
    }
    fn starts_with(&self, at: usize, s: &str) -> bool {
        let u = units(s);
        self.src.get(at..at + u.len()) == Some(&u[..])
    }
    /// `codePointAt(i)` with u, `charCodeAt(i)` without, and the position after it.
    fn code_point(&mut self) -> u32 {
        let hi = self.src[self.i] as u32;
        if self.unicode
            && (0xd800..0xdc00).contains(&hi)
            && let Some(lo) = self.at(self.i + 1).map(u32::from).filter(|lo| (0xdc00..0xe000).contains(lo))
        {
            self.i += 2;
            return (hi - 0xd800) * 0x400 + (lo - 0xdc00) + 0x10000;
        }
        self.i += 1;
        hi
    }

    fn parse(&mut self) -> Res<Node> {
        let n = self.alt()?;
        if self.i < self.src.len() {
            return Err(Unsupported); // unbalanced )
        }
        Ok(n)
    }
    fn alt(&mut self) -> Res<Node> {
        let mut a = vec![self.cat()?];
        while self.peek() == Some(b'|' as u16) {
            self.i += 1;
            a.push(self.cat()?);
        }
        Ok(if a.len() == 1 { a.pop().unwrap() } else { Node::Alt(a) })
    }
    fn cat(&mut self) -> Res<Node> {
        let mut a = Vec::new();
        while let Some(c) = self.peek().filter(|&c| c != b'|' as u16 && c != b')' as u16) {
            let _ = c;
            a.push(self.quant()?);
        }
        Ok(match a.len() {
            0 => Node::Empty,
            1 => a.pop().unwrap(),
            _ => Node::Cat(a),
        })
    }
    /// `/^\{(\d+)(,(\d*))?\}/` at the position: min, max and the length taken.
    fn braces(&self) -> Option<(f64, f64, usize)> {
        let s = self.src;
        let mut k = self.i + 1;
        let digits = |k: &mut usize| {
            let from = *k;
            while is_digit(s.get(*k).copied()) {
                *k += 1;
            }
            from_units(&s[from..*k])
        };
        let a = digits(&mut k);
        if a.is_empty() {
            return None;
        }
        let min: f64 = a.parse().unwrap();
        let max = if s.get(k) == Some(&(b',' as u16)) {
            k += 1;
            let b = digits(&mut k);
            if b.is_empty() { f64::INFINITY } else { b.parse().unwrap() }
        } else {
            min
        };
        (s.get(k) == Some(&(b'}' as u16))).then_some((min, max, k + 1 - self.i))
    }
    fn quant(&mut self) -> Res<Node> {
        let mut n = self.atom()?;
        loop {
            let (min, max) = match self.peek() {
                Some(0x2a) => (0.0, f64::INFINITY),
                Some(0x2b) => (1.0, f64::INFINITY),
                Some(0x3f) => (0.0, 1.0),
                Some(0x7b) => match self.braces() {
                    None if self.unicode => return Err(Unsupported), // lone {
                    None => return Ok(n),
                    Some((min, max, len)) => {
                        if max < min {
                            return Err(Unsupported);
                        }
                        self.i += len - 1;
                        (min, max)
                    }
                },
                _ => return Ok(n),
            };
            if n.is_assert() {
                return Err(Unsupported); // quantified assertion
            }
            self.i += 1;
            if self.peek() == Some(0x3f) {
                self.i += 1; // lazy: the same set of matches for test()
            }
            n = Node::Rep { n: Box::new(n), min, max };
        }
    }
    fn atom(&mut self) -> Res<Node> {
        let c = self.peek().unwrap_or(0);
        self.i += 1;
        match c {
            0x28 => {
                if self.starts_with(self.i, "?:") {
                    self.i += 2;
                } else if self.starts_with(self.i, "?<") && self.at(self.i + 2).is_some_and(|c| c != 0x3d && c != 0x21)
                {
                    let Some(end) = (self.i..self.src.len()).find(|&k| self.src[k] == b'>' as u16) else {
                        return Err(Unsupported); // group name
                    };
                    self.i = end + 1;
                } else if self.peek() == Some(0x3f) {
                    return Err(Unsupported); // lookaround
                }
                let n = self.alt()?;
                if self.peek() != Some(0x29) {
                    return Err(Unsupported); // unclosed (
                }
                self.i += 1;
                // A group around an assertion may be quantified, so it stays a group.
                Ok(if n.is_assert() { Node::Cat(vec![n]) } else { n })
            }
            0x5e => Ok(Node::Assert(Assert::Bol)),
            0x24 => Ok(Node::Assert(Assert::Eol)),
            0x2e => Ok(Node::Char(if self.dot_all { Pred::Any } else { Pred::NotLine })),
            0x5b => self.cls(),
            0x5c => self.escape(),
            0x29 | 0x2a | 0x2b | 0x3f => Err(Unsupported), // nothing to repeat
            0x5d | 0x7d | 0x7b if self.unicode => Err(Unsupported), // lone bracket
            _ => {
                self.i -= 1;
                let cp = self.code_point();
                self.lit(cp)
            }
        }
    }
    fn lit(&self, cp: u32) -> Res<Node> {
        if !self.ci {
            return Ok(Node::Char(Pred::Is(cp)));
        }
        let frag = if self.unicode { format!("\\u{{{cp:x}}}") } else { format!("\\u{cp:04x}") };
        Ok(Node::Char(Pred::Native(Rc::new(NativeChar::new(&units(&frag), true, self.unicode)?))))
    }
    /// The escape after a backslash, as a class item.
    fn esc_item(&mut self, in_class: bool) -> Res<Item> {
        let c = self.peek();
        self.i += 1;
        let Some(c) = c else { return Err(Unsupported) }; // trailing backslash
        match char::from_u32(c as u32).unwrap_or('\u{fffd}') {
            // Inside a class only; the engine tests the whole class.
            'd' | 'D' | 'w' | 'W' | 's' | 'S' => return Ok(Item::Set),
            'n' => return Ok(Item::Cp(10)),
            'r' => return Ok(Item::Cp(13)),
            't' => return Ok(Item::Cp(9)),
            'v' => return Ok(Item::Cp(11)),
            'f' => return Ok(Item::Cp(12)),
            '0' => {
                if is_digit(self.peek()) {
                    return Err(Unsupported); // octal
                }
                return Ok(Item::Cp(0));
            }
            'b' if in_class => return Ok(Item::Cp(8)),
            'b' => {}
            'c' => {
                let l = self.peek().unwrap_or(0);
                let letter = matches!(l, 65..=90 | 97..=122);
                if letter || (in_class && !self.unicode && (is_digit(Some(l)) || l == 95)) {
                    self.i += 1;
                    return Ok(Item::Cp(l as u32 % 32));
                }
                if self.unicode {
                    return Err(Unsupported);
                }
                // Annex B: a backslash before a c that starts no control escape is itself.
                self.i -= 1;
                return Ok(Item::Cp(92));
            }
            'x' => {
                return match hex_digits(self.src, self.i, 2, 2) {
                    Some((n, _)) => {
                        self.i += 2;
                        Ok(Item::Cp(n))
                    }
                    None if self.unicode => Err(Unsupported),
                    None => Ok(Item::Cp(120)),
                };
            }
            'u' => {
                if self.unicode
                    && self.peek() == Some(0x7b)
                    && let Some((n, len)) = hex_digits(self.src, self.i + 1, 1, 6)
                    && self.at(self.i + 1 + len) == Some(0x7d)
                {
                    self.i += len + 2;
                    return Ok(Item::Cp(n));
                }
                let Some((hi, _)) = hex_digits(self.src, self.i, 4, 4) else {
                    return if self.unicode { Err(Unsupported) } else { Ok(Item::Cp(117)) };
                };
                self.i += 4;
                // With u, an escaped surrogate pair is one code point.
                if self.unicode
                    && (0xd800..=0xdbff).contains(&hi)
                    && self.starts_with(self.i, "\\u")
                    && let Some((lo, _)) = hex_digits(self.src, self.i + 2, 4, 4)
                    && (0xdc00..=0xdfff).contains(&lo)
                {
                    self.i += 6;
                    return Ok(Item::Cp((hi - 0xd800) * 0x400 + (lo - 0xdc00) + 0x10000));
                }
                return Ok(Item::Cp(hi));
            }
            _ => {}
        }
        let ch = char::from_u32(c as u32);
        if matches!(ch, Some('1'..='9' | 'k' | 'p' | 'P')) {
            return Err(Unsupported); // backreference or property
        }
        if self.unicode && !ch.is_some_and(|ch| "$^\\.*+?()[]{}|/-".contains(ch)) {
            return Err(Unsupported); // identity escape
        }
        Ok(Item::Cp(c as u32))
    }
    fn escape(&mut self) -> Res<Node> {
        match self.peek() {
            Some(c @ (0x62 | 0x42)) => {
                self.i += 1;
                Ok(Node::Assert(if c == 0x62 { Assert::Wb } else { Assert::Nwb }))
            }
            Some(c) if b"dDwWsS".contains(&(c as u8)) && c < 0x80 => {
                self.i += 1;
                Ok(Node::Char(Pred::Native(Rc::new(NativeChar::new(&[0x5c, c], self.ci, self.unicode)?))))
            }
            _ => match self.esc_item(false)? {
                Item::Cp(cp) => self.lit(cp),
                Item::Set => Ok(Node::Char(Pred::Never)),
            },
        }
    }
    fn cls_atom(&mut self) -> Res<Item> {
        if self.peek() == Some(0x5c) {
            self.i += 1;
            return self.esc_item(true);
        }
        Ok(Item::Cp(self.code_point()))
    }
    /// The class is parsed here to find its end and refuse what is unsupported; the engine tests it.
    fn cls(&mut self) -> Res<Node> {
        let start = self.i - 1;
        if self.peek() == Some(0x5e) {
            self.i += 1;
        }
        while self.peek() != Some(0x5d) {
            if self.i >= self.src.len() {
                return Err(Unsupported); // unclosed [
            }
            let a = self.cls_atom()?;
            if self.peek() == Some(0x2d) && self.at(self.i + 1) != Some(0x5d) && self.i + 1 < self.src.len() {
                self.i += 1;
                let b = self.cls_atom()?;
                match (a, b) {
                    (Item::Cp(a), Item::Cp(b)) if b < a => return Err(Unsupported), // out of order
                    (Item::Cp(_), Item::Cp(_)) => {}
                    _ if self.unicode => return Err(Unsupported), // class range
                    _ => {}
                }
            }
        }
        self.i += 1;
        Ok(Node::Char(Pred::Native(Rc::new(NativeChar::new(&self.src[start..self.i], self.ci, self.unicode)?))))
    }
}

enum Op {
    Char(Pred, usize),
    Assert(Assert, usize),
    Split(usize, usize),
    Jmp(usize),
    Match,
}

struct Compiler {
    prog: Vec<Op>,
    steps: usize,
}

/// A target filled in once it exists.
const HOLE: usize = usize::MAX;

impl Compiler {
    fn emit(&mut self, op: Op) -> Res<usize> {
        if self.prog.len() >= MAX_STATES {
            return Err(Unsupported); // too large
        }
        self.prog.push(op);
        Ok(self.prog.len() - 1)
    }
    fn set_y(&mut self, s: usize) {
        let to = self.prog.len();
        if let Op::Split(_, y) = &mut self.prog[s] {
            *y = to;
        }
    }
    /// Code is laid out in order, so what follows a char or an assertion is the next instruction;
    /// splits and jumps out of a branch or a loop are filled in once their target exists.
    fn generate(&mut self, n: &Node) -> Res<()> {
        self.steps += 1;
        if self.steps > MAX_STEPS {
            return Err(Unsupported); // too many steps
        }
        match n {
            Node::Empty => {}
            Node::Char(p) => {
                let next = self.prog.len() + 1;
                self.emit(Op::Char(p.clone(), next))?;
            }
            Node::Assert(k) => {
                let next = self.prog.len() + 1;
                self.emit(Op::Assert(*k, next))?;
            }
            Node::Cat(a) => {
                for c in a {
                    self.generate(c)?;
                }
            }
            Node::Alt(a) => {
                // split L1, next; L1: a; jmp end; next: split ...; last: b
                let mut jumps = Vec::new();
                for (k, c) in a.iter().enumerate() {
                    if k < a.len() - 1 {
                        let next = self.prog.len() + 1;
                        let s = self.emit(Op::Split(next, HOLE))?;
                        self.generate(c)?;
                        jumps.push(self.emit(Op::Jmp(HOLE))?);
                        self.set_y(s);
                    } else {
                        self.generate(c)?;
                    }
                }
                let end = self.prog.len();
                for j in jumps {
                    self.prog[j] = Op::Jmp(end);
                }
            }
            Node::Rep { n, min, max } => {
                let mut k = 0.0;
                while k < *min {
                    self.generate(n)?;
                    k += 1.0;
                }
                if *max == f64::INFINITY {
                    // L: split body, end; body; jmp L
                    let next = self.prog.len() + 1;
                    let s = self.emit(Op::Split(next, HOLE))?;
                    self.generate(n)?;
                    self.emit(Op::Jmp(s))?;
                    self.set_y(s);
                } else {
                    let mut outs = Vec::new();
                    let mut k = *min;
                    while k < *max {
                        let next = self.prog.len() + 1;
                        outs.push(self.emit(Op::Split(next, HOLE))?);
                        self.generate(n)?;
                        k += 1.0;
                    }
                    for s in outs {
                        self.set_y(s);
                    }
                }
            }
        }
        Ok(())
    }
}

/// A compiled regex key (`compileLore`'s matcher).
pub struct Lore {
    prog: Vec<Op>,
    multiline: bool,
    unicode: bool,
    sticky: bool,
    word_ui: bool,
}

/// `compileLore(source, flags)`: `None` when the pattern uses what this matcher doesn't support
/// (backreferences, lookaround, the v flag) or is invalid.
pub fn compile_lore(source: &[u16], flags: &str) -> Option<Lore> {
    let mut seen = String::new();
    for c in flags.chars() {
        if !"gimsuyd".contains(c) || seen.contains(c) {
            return None;
        }
        seen.push(c);
    }
    let f = |k| flags.contains(k);
    // The engine still rejects what is invalid; its object is never run.
    RegExp::new(&String::from_utf16(source).ok()?, flags).ok()?;
    let root = Parser { src: source, ci: f('i'), dot_all: f('s'), unicode: f('u'), i: 0 }.parse().ok()?;
    let mut c = Compiler { prog: Vec::new(), steps: 0 };
    c.generate(&root).ok()?;
    c.emit(Op::Match).ok()?;
    Some(Lore { prog: c.prog, multiline: f('m'), unicode: f('u'), sticky: f('y'), word_ui: f('u') && f('i') })
}

impl Lore {
    /// `test(text)` on a fresh matcher.
    pub fn test(&self, text: &str) -> bool {
        let cs: Vec<u32> = if self.unicode {
            text.chars().map(u32::from).collect()
        } else {
            units(text).into_iter().map(u32::from).collect()
        };
        let n = cs.len();
        let at = |k: isize| -> i64 { if k >= 0 && (k as usize) < n { cs[k as usize] as i64 } else { -1 } };
        let word = |c: i64| c >= 0 && if self.word_ui { is_word_ui(c) } else { is_word(c) };
        let ok = |kind: Assert, pos: usize| {
            let (prev, cur) = (at(pos as isize - 1), at(pos as isize));
            match kind {
                Assert::Bol => pos == 0 || (self.multiline && is_line(prev)),
                Assert::Eol => pos == n || (self.multiline && is_line(cur)),
                Assert::Wb => word(prev) != word(cur),
                Assert::Nwb => word(prev) == word(cur),
            }
        };
        let mut mark = vec![usize::MAX; self.prog.len()];
        // Adds pc and its epsilon closure at position pos; true on reaching Match.
        let add = |list: &mut Vec<usize>, mark: &mut Vec<usize>, pc0: usize, pos: usize| -> bool {
            let mut stack = vec![pc0];
            while let Some(pc) = stack.pop() {
                if mark[pc] == pos {
                    continue;
                }
                mark[pc] = pos;
                match &self.prog[pc] {
                    Op::Match => return true,
                    Op::Jmp(x) => stack.push(*x),
                    Op::Split(x, y) => {
                        stack.push(*y);
                        stack.push(*x);
                    }
                    Op::Assert(k, x) => {
                        if ok(*k, pos) {
                            stack.push(*x);
                        }
                    }
                    Op::Char(..) => list.push(pc),
                }
            }
            false
        };
        let (mut clist, mut nlist) = (Vec::new(), Vec::new());
        for pos in 0.. {
            // A new attempt starts at every position (only the first when sticky).
            if (pos == 0 || !self.sticky) && add(&mut clist, &mut mark, 0, pos) {
                return true;
            }
            let Some(&c) = cs.get(pos) else { return false };
            if clist.is_empty() {
                if self.sticky {
                    return false;
                }
                continue;
            }
            for &pc in &clist {
                if let Op::Char(p, x) = &self.prog[pc]
                    && p.test(c)
                    && add(&mut nlist, &mut mark, *x, pos + 1)
                {
                    return true;
                }
            }
            std::mem::swap(&mut clist, &mut nlist);
            nlist.clear();
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lore(src: &str, flags: &str) -> Option<Lore> {
        compile_lore(&units(src), flags)
    }

    #[test]
    fn a_backtracking_bomb_runs_in_linear_time() {
        let l = lore("(a+)+$", "").unwrap();
        assert!(!l.test(&format!("{}!", "a".repeat(5000))));
        assert!(l.test("aaa"));
    }

    #[test]
    fn what_it_refuses_matches_nothing() {
        for (s, f) in [("(a)\\1", ""), ("(?=a)", ""), ("a", "v"), ("[", ""), ("\\p{L}", "u"), ("a", "gg")] {
            assert!(lore(s, f).is_none(), "{s}/{f}");
        }
    }

    #[test]
    fn classes_words_and_case_follow_the_engine() {
        assert!(lore("\\bhat\\b", "i").unwrap().test("My HAT!"));
        assert!(!lore("\\bhat\\b", "i").unwrap().test("that"));
        assert!(lore("^[a-c]{2,3}$", "m").unwrap().test("x\nabc\ny"));
        assert!(lore("k", "iu").unwrap().test("\u{212a}"));
        assert!(!lore("k", "i").unwrap().test("\u{212a}"));
        assert!(lore("a.c", "s").unwrap().test("a\nc"));
        assert!(!lore("a.c", "").unwrap().test("a\nc"));
        assert!(lore("b", "y").is_some_and(|l| !l.test("ab")));
    }

    #[test]
    fn macros_fill_both_spellings() {
        assert_eq!(fill_macros("{{ Char }} and <user>, {{user}}", "Boxy", "Ann"), "Boxy and Ann, Ann");
    }
}
