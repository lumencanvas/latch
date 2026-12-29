//! bellowsjs 1.0.0's SFZ reader (src/io/sfz.ts `parseSfz`) and the sampler zone each region
//! makes (engines/soundfont.ts `samplerBankFromSfz`), as LATCH's SFZ Instrument uses them: no
//! `#include` resolver, so an include is an error; the option bounds at their defaults.
//!
//! Lengths are JavaScript's, in UTF-16 units, where the bounds count them.

use latch_value::number::{js_trim, number_to_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::Arc;

const MAX_EXPANDED_LENGTH: usize = 65536;
const MAX_TOTAL_EXPANDED: usize = 16 * 1024 * 1024;
const MAX_DEFINES: usize = 1024;
const MAX_TOTAL_INPUT: usize = 8 * 1024 * 1024;

/// `SfzLoopMode`.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum LoopMode {
    NoLoop,
    OneShot,
    Continuous,
    Sustain,
}

/// `SfzRegion`, as far as the sampler reads it (`other` and the keyswitches are parsed, not
/// played).
#[derive(Clone, Debug)]
pub struct Region {
    pub sample: String,
    pub lokey: f64,
    pub hikey: f64,
    pub pitch_keycenter: f64,
    pub lovel: f64,
    pub hivel: f64,
    pub loop_mode: Option<LoopMode>,
    pub loop_start: Option<f64>,
    pub loop_end: Option<f64>,
    pub offset: f64,
    pub tune: f64,
    pub transpose: f64,
    pub volume: f64,
    pub pan: f64,
    /// delay, attack, hold, decay, sustain (percent), release.
    pub ampeg: [f64; 6],
    pub seq_length: f64,
    pub seq_position: f64,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JavaScript's `\s`.
fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// `\w`.
fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `[A-Za-z0-9_$]`.
fn is_name(c: char) -> bool {
    is_word(c) || c == '$'
}

fn skip_space(s: &[char], mut i: usize) -> usize {
    while i < s.len() && is_js_space(s[i]) {
        i += 1;
    }
    i
}

/// `/^\s*#include\s+"([^"]*)"\s*$/`: the path.
fn include_of(line: &str) -> Option<String> {
    let s: Vec<char> = line.chars().collect();
    let mut i = skip_space(&s, 0);
    let word: Vec<char> = "#include".chars().collect();
    if s.get(i..i + word.len()) != Some(&word[..]) {
        return None;
    }
    i += word.len();
    let j = skip_space(&s, i);
    if j == i || s.get(j) != Some(&'"') {
        return None;
    }
    let close = (j + 1..s.len()).find(|&k| s[k] == '"')?;
    if skip_space(&s, close + 1) != s.len() {
        return None;
    }
    Some(s[j + 1..close].iter().collect())
}

/// `/^\s*#define\s+(\$\w+)\s+(\S+)\s*$/`: the name and its value.
fn define_of(line: &str) -> Option<(String, String)> {
    let s: Vec<char> = line.chars().collect();
    let mut i = skip_space(&s, 0);
    let word: Vec<char> = "#define".chars().collect();
    if s.get(i..i + word.len()) != Some(&word[..]) {
        return None;
    }
    i += word.len();
    let j = skip_space(&s, i);
    if j == i || s.get(j) != Some(&'$') {
        return None;
    }
    let mut k = j + 1;
    while k < s.len() && is_word(s[k]) {
        k += 1;
    }
    if k == j + 1 {
        return None;
    }
    let v = skip_space(&s, k);
    if v == k || v == s.len() {
        return None;
    }
    let mut e = v;
    while e < s.len() && !is_js_space(s[e]) {
        e += 1;
    }
    if skip_space(&s, e) != s.len() {
        return None;
    }
    Some((s[j..k].iter().collect(), s[v..e].iter().collect()))
}

/// `sfzNoteValue`: a MIDI number, or a name like c4, f#3, eb2 (c4 = 60).
pub fn note_value(value: &str) -> Option<f64> {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let int = |s: &str| s.parse::<f64>().ok();
    if digits(value.strip_prefix('-').unwrap_or(value)) {
        return int(value);
    }
    let v = value.to_lowercase();
    let mut c = v.chars();
    let semis = match c.next()? {
        'c' => 0.0,
        'd' => 2.0,
        'e' => 4.0,
        'f' => 5.0,
        'g' => 7.0,
        'a' => 9.0,
        'b' => 11.0,
        _ => return None,
    };
    let rest = c.as_str();
    let octave = |s: &str| if digits(s.strip_prefix('-').unwrap_or(s)) { int(s) } else { None };
    // `(#|b)?` takes the accidental when what follows is still an octave.
    let (acc, oct) = match rest.chars().next() {
        Some('#') if octave(&rest[1..]).is_some() => (1.0, octave(&rest[1..])),
        Some('b') if octave(&rest[1..]).is_some() => (-1.0, octave(&rest[1..])),
        _ => (0.0, octave(rest)),
    };
    Some((oct? + 1.0) * 12.0 + semis + acc)
}

fn note_of(name: &str, value: &str) -> Result<f64, String> {
    note_value(value).ok_or_else(|| format!("sfz: invalid note value \"{value}\" for {name}"))
}

fn num_of(name: &str, value: &str) -> Result<f64, String> {
    let v = to_number(&Value::Str(value.to_owned()));
    if value.is_empty() || !v.is_finite() {
        return Err(format!("sfz: invalid numeric value \"{value}\" for {name}"));
    }
    Ok(v)
}

fn build_region(merged: &indexmap::IndexMap<String, String>, default_path: &str) -> Result<Option<Region>, String> {
    let Some(sample) = merged.get("sample").filter(|s| !s.is_empty()) else { return Ok(None) };
    let mut r = Region {
        sample: format!("{default_path}{sample}").replace('\\', "/"),
        lokey: 0.0,
        hikey: 127.0,
        pitch_keycenter: 60.0,
        lovel: 0.0,
        hivel: 127.0,
        loop_mode: None,
        loop_start: None,
        loop_end: None,
        offset: 0.0,
        tune: 0.0,
        transpose: 0.0,
        volume: 0.0,
        pan: 0.0,
        ampeg: [0.0, 0.0, 0.0, 0.0, 100.0, 0.0],
        seq_length: 1.0,
        seq_position: 1.0,
    };
    // `key` first, so lokey, hikey and pitch_keycenter can override it.
    if let Some(key) = merged.get("key") {
        let k = note_of("key", key)?;
        (r.lokey, r.hikey, r.pitch_keycenter) = (k, k, k);
    }
    for (name, value) in merged {
        let n = || num_of(name, value);
        match name.as_str() {
            "sample" | "key" => {}
            "lokey" => r.lokey = note_of(name, value)?,
            "hikey" => r.hikey = note_of(name, value)?,
            "pitch_keycenter" => r.pitch_keycenter = note_of(name, value)?,
            "lovel" => r.lovel = n()?,
            "hivel" => r.hivel = n()?,
            "loop_mode" | "loopmode" => {
                r.loop_mode = Some(match value.as_str() {
                    "no_loop" => LoopMode::NoLoop,
                    "one_shot" => LoopMode::OneShot,
                    "loop_continuous" => LoopMode::Continuous,
                    "loop_sustain" => LoopMode::Sustain,
                    _ => return Err(format!("sfz: unknown loop_mode \"{value}\"")),
                })
            }
            "loop_start" | "loopstart" => r.loop_start = Some(n()?),
            "loop_end" | "loopend" => r.loop_end = Some(n()?),
            "offset" => r.offset = n()?,
            "tune" => r.tune = n()?,
            "transpose" => r.transpose = n()?,
            "volume" => r.volume = n()?,
            "pan" => r.pan = n()?,
            "amp_veltrack" | "lorand" | "hirand" | "group" | "off_by" => {
                n()?;
            }
            "ampeg_delay" => r.ampeg[0] = n()?,
            "ampeg_attack" => r.ampeg[1] = n()?,
            "ampeg_hold" => r.ampeg[2] = n()?,
            "ampeg_decay" => r.ampeg[3] = n()?,
            "ampeg_sustain" => r.ampeg[4] = n()?,
            "ampeg_release" => r.ampeg[5] = n()?,
            "seq_length" => r.seq_length = n()?,
            "seq_position" => r.seq_position = n()?,
            "sw_lokey" | "sw_hikey" | "sw_last" | "sw_down" | "sw_up" | "sw_default" => {
                note_of(name, value)?;
            }
            _ => {}
        }
    }
    Ok(Some(r))
}

/// `tokenizeLine`: each `<header>` and `opcode=` in a line: where it starts, the header's text or
/// the opcode's name, and where its value starts.
fn tokenize(text: &[char]) -> Vec<(usize, Option<String>, String, usize)> {
    let mut tokens = Vec::new();
    let n = text.len();
    let find_gt = |from: usize| (from..n).find(|&k| text[k] == '>');
    let mut gt = find_gt(0);
    let mut i = 0;
    while i < n {
        let c = text[i];
        if c == '<' {
            while let Some(g) = gt.filter(|&g| g <= i) {
                gt = find_gt(g + 1);
            }
            if let Some(g) = gt {
                tokens.push((i, Some(text[i + 1..g].iter().collect()), String::new(), 0));
                i = g + 1;
                continue;
            }
            i += 1;
            continue;
        }
        if is_name(c) {
            let mut j = i + 1;
            while j < n && is_name(text[j]) {
                j += 1;
            }
            if j < n && text[j] == '=' {
                tokens.push((i, None, text[i..j].iter().collect(), j + 1));
                i = j + 1;
            } else {
                i = j;
            }
            continue;
        }
        i += 1;
    }
    tokens
}

/// Which scope opcodes land in.
#[derive(Clone, Copy, PartialEq)]
enum Scope {
    Control,
    Global,
    Master,
    Group,
    Region,
    Discard,
}

type Opcodes = indexmap::IndexMap<String, String>;

#[derive(Default)]
struct Parser {
    regions: Vec<Region>,
    total_input: usize,
    total_expanded: usize,
    defines: Opcodes,
    default_path: String,
    control: Opcodes,
    global: Opcodes,
    master: Opcodes,
    group: Opcodes,
    pending: Option<Opcodes>,
    pending_default_path: String,
    discard: Opcodes,
    scope: Option<Scope>,
}

impl Parser {
    fn feed(&mut self, text: &str) -> Result<(), String> {
        self.total_input += utf16_len(text);
        if self.total_input > MAX_TOTAL_INPUT {
            return Err(format!("sfz: total input exceeds {MAX_TOTAL_INPUT} characters"));
        }
        // CR, LF and CRLF all end a line.
        for raw in text.split("\r\n").flat_map(|l| l.split(['\r', '\n'])) {
            let line = raw.find("//").map_or(raw, |i| &raw[..i]);
            if js_trim(line).is_empty() {
                continue;
            }
            if let Some(path) = include_of(line) {
                return Err(format!("sfz: #include \"{path}\" but no resolver was provided"));
            }
            if let Some((name, value)) = define_of(line) {
                if !self.defines.contains_key(&name) && self.defines.len() >= MAX_DEFINES {
                    return Err(format!("sfz: more than {MAX_DEFINES} #define directives"));
                }
                let value = self.substitute(&value)?;
                self.defines.insert(name, value);
                continue;
            }
            let line = self.substitute(line)?;
            self.line(&line)?;
        }
        Ok(())
    }

    fn substitute(&mut self, text: &str) -> Result<String, String> {
        if self.defines.is_empty() || !text.contains('$') {
            return Ok(text.to_owned());
        }
        // Longest names first (a stable sort), so $NOTE2 wins over $NOTE.
        let mut names: Vec<&String> = self.defines.keys().collect();
        names.sort_by_key(|n| std::cmp::Reverse(utf16_len(n)));
        let mut out = text.to_owned();
        let mut expanded = false;
        for n in names {
            let value = &self.defines[n];
            let hits = out.matches(n.as_str()).count();
            if hits == 0 {
                continue;
            }
            let grown = utf16_len(&out) as i64 + hits as i64 * (utf16_len(value) as i64 - utf16_len(n) as i64);
            if grown > MAX_EXPANDED_LENGTH as i64 {
                return Err(format!("sfz: #define expansion of {n} exceeds {MAX_EXPANDED_LENGTH} characters"));
            }
            out = out.replace(n.as_str(), value);
            expanded = true;
        }
        if expanded {
            self.total_expanded += utf16_len(&out);
            if self.total_expanded > MAX_TOTAL_EXPANDED {
                return Err(format!("sfz: #define expansion totals more than {MAX_TOTAL_EXPANDED} characters"));
            }
        }
        Ok(out)
    }

    fn line(&mut self, text: &str) -> Result<(), String> {
        let chars: Vec<char> = text.chars().collect();
        let tokens = tokenize(&chars);
        for (i, (_, header, name, value_from)) in tokens.iter().enumerate() {
            if let Some(h) = header {
                self.header(&js_trim(h).to_lowercase())?;
                continue;
            }
            let to = tokens.get(i + 1).map_or(chars.len(), |t| t.0);
            let value: String = chars[*value_from..to].iter().collect();
            self.opcode(name.to_lowercase(), js_trim(&value).to_owned());
        }
        Ok(())
    }

    fn header(&mut self, name: &str) -> Result<(), String> {
        self.finalize()?;
        self.scope = Some(match name {
            "control" => Scope::Control,
            "global" => {
                (self.global, self.master, self.group) = Default::default();
                Scope::Global
            }
            "master" => {
                (self.master, self.group) = Default::default();
                Scope::Master
            }
            "group" => {
                self.group = Opcodes::new();
                Scope::Group
            }
            "region" => {
                self.pending = Some(Opcodes::new());
                self.pending_default_path.clone_from(&self.default_path);
                Scope::Region
            }
            // curve, effect and unknown headers: parsed, their contents dropped.
            _ => {
                self.discard = Opcodes::new();
                Scope::Discard
            }
        });
        Ok(())
    }

    fn opcode(&mut self, name: String, value: String) {
        if name == "default_path" {
            self.default_path = value.replace('\\', "/");
            return;
        }
        let scope = match self.scope.unwrap_or(Scope::Global) {
            Scope::Control => &mut self.control,
            Scope::Global => &mut self.global,
            Scope::Master => &mut self.master,
            Scope::Group => &mut self.group,
            Scope::Region => self.pending.as_mut().expect("a region's scope is its pending map"),
            Scope::Discard => &mut self.discard,
        };
        scope.insert(name, value);
    }

    fn finalize(&mut self) -> Result<(), String> {
        let Some(pending) = self.pending.take() else { return Ok(()) };
        let mut merged = self.global.clone();
        for (k, v) in self.master.iter().chain(&self.group).chain(&pending) {
            merged.insert(k.clone(), v.clone());
        }
        if let Some(r) = build_region(&merged, &self.pending_default_path)? {
            self.regions.push(r);
        }
        Ok(())
    }
}

/// `parseSfz(text)` (no resolver): the regions, or the message it threw.
pub fn parse(text: &str) -> Result<Vec<Region>, String> {
    let mut p = Parser::default();
    p.feed(text)?;
    p.finalize()?;
    Ok(p.regions)
}

/// bellows' `clamp`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// `samplerBankFromSfz`'s zones, a region at a time, its samples loaded in turn (each distinct
/// path once): its round-robin groups numbered as they're first met.
#[derive(Default)]
pub struct BankBuild {
    next: usize,
    samples: HashMap<String, (Arc<Vec<f32>>, f64)>,
    groups: HashMap<String, f64>,
    next_group: f64,
    pub zones: Vec<Value>,
}

impl BankBuild {
    /// Zones made for every region whose sample is loaded, in order: the path of the next one to
    /// load, or `None` once every region has its zone.
    pub fn step<'a>(&mut self, regions: &'a [Region]) -> Option<&'a str> {
        while let Some(r) = regions.get(self.next) {
            let Some((data, rate)) = self.samples.get(&r.sample).cloned() else { return Some(&r.sample) };
            let zone = self.zone(r, &data, rate);
            self.zones.push(zone);
            self.next += 1;
        }
        None
    }

    /// A sample loaded: `data` (mono) at `rate`.
    pub fn loaded(&mut self, path: &str, data: Arc<Vec<f32>>, rate: f64) {
        self.samples.insert(path.to_owned(), (data, rate));
    }

    fn zone(&mut self, r: &Region, data: &[f32], rate: f64) -> Value {
        let offset = r.offset.floor().max(0.0);
        let from = if offset >= data.len() as f64 { data.len() } else { offset as usize };
        let has_points = r.loop_start.is_some() && r.loop_end.is_some();
        let mode = match r.loop_mode {
            Some(LoopMode::Continuous) => "loop",
            Some(LoopMode::Sustain) => "loopRelease",
            Some(LoopMode::NoLoop | LoopMode::OneShot) => "none",
            None if has_points => "loop",
            None => "none",
        };
        let (loop_start, loop_end) = match (r.loop_start, r.loop_end) {
            (Some(s), Some(e)) if mode != "none" => (Value::Num(s - offset), Value::Num(e + 1.0 - offset)),
            _ => (Value::Undefined, Value::Undefined),
        };
        let (group, position) = if r.seq_length > 1.0 {
            let key = [r.lokey, r.hikey, r.lovel, r.hivel, r.seq_length].map(number_to_string).join("|");
            let g = match self.groups.get(&key) {
                Some(&g) => g,
                None => {
                    self.next_group += 1.0;
                    self.groups.insert(key, self.next_group);
                    self.next_group
                }
            };
            (Value::Num(g), Value::Num(r.seq_position))
        } else {
            (Value::Undefined, Value::Undefined)
        };
        let [_, attack, hold, decay, sustain, release] = r.ampeg;
        let env = if r.ampeg == [0.0, 0.0, 0.0, 0.0, 100.0, 0.0] {
            Value::Undefined
        } else {
            let mut m = Map::new();
            for (k, v) in [
                ("attack", attack),
                ("hold", hold),
                ("decay", decay),
                ("sustain", clamp(sustain / 100.0, 0.0, 1.0)),
                ("release", release),
            ] {
                m.insert(k.to_owned(), Value::Num(v));
            }
            Value::object(m)
        };
        let mut m = Map::new();
        for (k, v) in [
            ("data", Value::F32(Arc::new(data[from..].to_vec()))),
            ("sampleRate", Value::Num(rate)),
            ("rootKey", Value::Num(r.pitch_keycenter)),
            ("fineTune", Value::Num(r.tune + r.transpose * 100.0)),
            ("keyLo", Value::Num(r.lokey)),
            ("keyHi", Value::Num(r.hikey)),
            ("velLo", Value::Num(r.lovel)),
            ("velHi", Value::Num(r.hivel)),
            ("loopStart", loop_start),
            ("loopEnd", loop_end),
            ("loopMode", Value::from(mode)),
            ("gainDb", Value::Num(r.volume)),
            ("pan", Value::Num(clamp(r.pan / 100.0, -1.0, 1.0))),
            ("env", env),
            ("roundRobinGroup", group),
            ("seqPosition", position),
        ] {
            m.insert(k.to_owned(), v);
        }
        Value::object(m)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_and_lines() {
        assert_eq!(note_value("c4"), Some(60.0));
        assert_eq!(note_value("F#3"), Some(54.0));
        assert_eq!(note_value("eb2"), Some(39.0));
        assert_eq!(note_value("b-1"), Some(11.0));
        assert_eq!(note_value("bb-1"), Some(10.0));
        assert_eq!(note_value("-7"), Some(-7.0));
        assert_eq!(note_value("h3"), None);
        assert_eq!(note_value("c#"), None);
        let r = parse("<region> sample=a b.wav key=c4 // note\r<region>lokey=1 sample=x\\y.wav").unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!((r[0].sample.as_str(), r[0].lokey, r[0].hikey), ("a b.wav", 60.0, 60.0));
        assert_eq!((r[1].sample.as_str(), r[1].lokey), ("x/y.wav", 1.0));
        assert_eq!(define_of(" #define $A 12 "), Some(("$A".into(), "12".into())));
        assert_eq!(define_of("#define $A 1 2"), None);
        assert_eq!(include_of("#include \"x.sfz\""), Some("x.sfz".into()));
    }

    #[test]
    fn errors_are_bellows() {
        assert_eq!(parse("<region> sample=a lovel=x").unwrap_err(), "sfz: invalid numeric value \"x\" for lovel");
        assert_eq!(parse("#include \"x.sfz\"").unwrap_err(), "sfz: #include \"x.sfz\" but no resolver was provided");
        assert_eq!(parse("<region> sample=a loop_mode=y").unwrap_err(), "sfz: unknown loop_mode \"y\"");
    }
}
