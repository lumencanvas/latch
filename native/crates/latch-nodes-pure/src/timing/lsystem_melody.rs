//! `lsystem-melody`: src/renderer/registry/timing/lsystem-melody/node.ts

use super::theory::{get_scale, pulse};
use crate::bellows::lsystem::grow;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_round, number_to_string, string_to_number};
use latch_value::regexp::RegExp;
use latch_value::{Value, jsstr};
use std::collections::HashMap;
use std::sync::LazyLock;

static RULE: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^\s*(\S)\s*=\s*(.*?)\s*$", "").expect("valid"));
static MAPPING: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^\s*(\S)\s*=\s*(\S+)\s*$", "").expect("valid"));
static REST: LazyLock<RegExp> = LazyLock::new(|| RegExp::new("^rest$", "i").expect("valid"));

/// Longest grown string kept (a rule like A=AA doubles every generation).
const MAX_LENGTH: usize = 4096;

/// The first two groups of `re` on `part`. `(\S)` is one UTF-16 unit, and never half a pair (the
/// other half would have to match `\s*=`), so one character.
fn key_and_value(re: &RegExp, part: &str) -> Option<(char, String)> {
    let units = jsstr::units(part);
    let m = re.exec(&units)?;
    let key = m.group(&units, 1)?.chars().next()?;
    Some((key, m.group(&units, 2).unwrap_or_default()))
}

/// `parseRules`: "A=AB, B=CA" → { A: 'AB', B: 'CA' }; parts that don't match are skipped, and a
/// key given twice keeps the later rule.
pub fn parse_rules(text: &str) -> HashMap<char, String> {
    jsstr::split(text, ",", None).iter().filter_map(|part| key_and_value(&RULE, part)).collect()
}

/// `parseMapping`: "A=0, B=2, -=rest" → { A: 0, B: 2, '-': null }; a value neither 'rest' (any
/// case) nor a finite number is skipped, numbers are rounded.
pub fn parse_mapping(text: &str) -> HashMap<char, Option<f64>> {
    let mut map = HashMap::new();
    for part in jsstr::split(text, ",", None) {
        let Some((key, value)) = key_and_value(&MAPPING, &part) else { continue };
        if REST.test(&value) {
            map.insert(key, None);
        } else {
            let n = string_to_number(&value);
            if n.is_finite() {
                map.insert(key, Some(js_round(n)));
            }
        }
    }
    map
}

#[derive(Default)]
pub struct LsystemMelody {
    sig: String,
    degrees: Vec<Option<f64>>,
    symbols: Vec<char>,
    /// The `sequence` output: the grown string, cut to 256 units and marked when longer.
    sequence: String,
    step: usize,
    started: bool,
}

impl Node for LsystemMelody {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let axiom = ctx.str("axiom", "A");
        let rules_text = ctx.str("rules", "");
        let gens = js_max(0.0, js_min(8.0, js_round(ctx.num("generations", 4.0))));
        let mapping_text = ctx.str("mapping", "");

        let sig = format!("{axiom}|{rules_text}|{}|{mapping_text}", number_to_string(gens));
        if self.sig != sig {
            let grown = grow(&axiom, &parse_rules(&rules_text), gens as usize, MAX_LENGTH)?;
            let mapping = parse_mapping(&mapping_text);
            // A pair cut in half at the end is a lone surrogate to JavaScript, which no mapping
            // key (a whole character) matches.
            let whole = match grown.last() {
                Some(u) if (0xd800..0xdc00).contains(u) => &grown[..grown.len() - 1],
                _ => &grown[..],
            };
            self.symbols = jsstr::from_units(whole).chars().filter(|c| mapping.contains_key(c)).collect();
            self.degrees = self.symbols.iter().map(|c| mapping[c]).collect();
            self.sequence = if grown.len() > 256 {
                jsstr::from_units(&grown[..256]) + "…"
            } else {
                jsstr::from_units(&grown)
            };
            self.sig = sig;
            self.step = 0;
            self.started = false;
        }
        if ctx.trig("reset") {
            self.step = 0;
            self.started = false;
        }
        let n = self.degrees.len();
        let mut fire = false;
        if ctx.trig("clock") && n > 0 {
            if !self.started {
                self.started = true;
            } else {
                self.step = (self.step + 1) % n;
            }
            fire = self.degrees[self.step].is_some();
        }
        let scale = get_scale(&Value::Str(ctx.str("root", "C")), &Value::Str(ctx.str("scaleName", "minor pentatonic")))?;
        let deg = if n > 0 { self.degrees[self.step] } else { None };
        let octave = js_max(1.0, js_min(7.0, js_round(ctx.num("octave", 4.0))));
        let note = deg.map_or(60.0, |d| js_max(0.0, js_min(127.0, scale.degree_to_midi(d, octave))));

        Ok(outputs([
            ("note", Value::Num(note)),
            ("trigger", pulse(fire)),
            ("gate", Value::Bool(self.started && deg.is_some())),
            ("symbol", Value::Str(self.symbols.get(self.step).map(char::to_string).unwrap_or_default())),
            ("step", Value::Num(self.step as f64)),
            ("length", Value::Num(n as f64)),
            ("sequence", Value::Str(self.sequence.clone())),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<LsystemMelody>("lsystem-melody")];
