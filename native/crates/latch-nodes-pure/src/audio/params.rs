//! The bellows nodes' pure config (registry/audio/bellows-instrument/engineParams.ts and
//! registry/audio/bellows-fx/fxParams.ts): a node's controls to what its channel should be.

use super::defs::defs;
use latch_value::number::{js_max, js_min, js_pow, js_round, js_trim, string_to_number, to_js_string};
use latch_value::object::{inherited, set};
use latch_value::{Map, Value};

/// `VoiceConfig`: what a voice node's controls resolve to.
#[derive(Debug, Clone, PartialEq)]
pub struct VoiceConfig {
    /// '' for manual; else a preset id.
    pub preset: String,
    pub engine: String,
    /// Manual-mode engine params, raw overrides included.
    pub params: Map,
    pub insert_fx: Option<String>,
    pub fx_params: Map,
    /// Preset dials, in preset mode (`readMacros`); `None` in manual.
    pub macros: Option<Map>,
    pub send: f64,
    pub gain: f64,
    pub pan: f64,
}

/// `numOf(v, fallback)` of engineParams.ts: a finite number, else the fallback.
fn num_of(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Num(x) if x.is_finite() => *x,
        _ => fallback,
    }
}

/// `o[name]` of a params record: a number, `None` where absent, and an inherited member (a
/// function: never a number, never `undefined`) as `Some(NaN)`-like "not this value".
fn member(o: &Map, name: &str) -> Member {
    match o.get(name) {
        Some(Value::Num(x)) => Member::Num(*x),
        Some(_) => Member::Other,
        None if name != "__proto__" && inherited(name).is_some() => Member::Other,
        None if name == "__proto__" => Member::Other,
        None => Member::Absent,
    }
}

#[derive(PartialEq)]
enum Member {
    Num(f64),
    /// Present but not a number (an inherited function).
    Other,
    Absent,
}

/// `name in o`, for a plain object: its own keys and `Object.prototype`'s.
fn has(o: &Map, name: &str) -> bool {
    o.contains_key(name) || inherited(name).is_some()
}

/// `parseRawParams`: a JSON object or `k=v, k2=v2` pairs to numbers; bad entries are dropped.
pub fn parse_raw_params(raw: &Value) -> Map {
    let mut out = Map::new();
    let take = |out: &mut Map, k: &str, v: &Value| {
        let n = match v {
            Value::Num(x) => *x,
            Value::Str(s) if !js_trim(s).is_empty() => string_to_number(s),
            _ => f64::NAN,
        };
        // `out['__proto__'] = n` sets the prototype, which a number can't be: nothing happens.
        if !k.is_empty() && n.is_finite() && k != "__proto__" {
            set(out, k.to_owned(), Value::Num(n));
        }
    };
    match raw {
        Value::Undefined | Value::Null => out,
        Value::Object(o) => {
            for (k, v) in o.iter() {
                take(&mut out, k, v);
            }
            out
        }
        Value::Array(a) => {
            for (i, v) in a.iter().enumerate() {
                take(&mut out, &i.to_string(), v);
            }
            out
        }
        Value::Bytes(b) => {
            for (i, v) in b.iter().enumerate() {
                take(&mut out, &i.to_string(), &Value::Num(f64::from(*v)));
            }
            out
        }
        Value::Str(s) => {
            let s = js_trim(s);
            if s.is_empty() {
                return out;
            }
            if s.starts_with('{') {
                if let Ok(Value::Object(o)) = latch_value::json::parse(s) {
                    for (k, v) in o.iter() {
                        take(&mut out, k, v);
                    }
                }
                return out;
            }
            for pair in s.split([',', '\n', ';']) {
                let Some(eq) = pair.find('=') else { continue };
                let (k, v) = (js_trim(&pair[..eq]), js_trim(&pair[eq + 1..]));
                take(&mut out, k, &Value::Str(v.to_owned()));
            }
            out
        }
        _ => out,
    }
}

/// `readMacros`: the preset dials set (a finite number, not 0).
fn read_macros(control: &dyn Fn(&str) -> Value) -> Map {
    let mut out = Map::new();
    for m in &defs().macros {
        if let Value::Num(v) = control(&format!("m_{m}"))
            && v.is_finite()
            && v != 0.0
        {
            out.insert(m.clone(), Value::Num(v));
        }
    }
    out
}

/// `resolveVoiceConfig(ctx.controls)`.
pub fn resolve_voice_config(control: &dyn Fn(&str) -> Value) -> VoiceConfig {
    let d = defs();
    let preset_raw = match control("preset") {
        v if v.is_nullish() => String::new(),
        v => to_js_string(&v),
    };
    let preset = if d.is_preset(&preset_raw) { preset_raw } else { String::new() };
    let engine_raw = to_js_string(&control("engine"));
    let engine = if d.engines.contains(&engine_raw) { engine_raw } else { "va".to_owned() };
    let mut params = Map::new();
    let mut insert_fx = None;
    let mut fx_params = Map::new();
    if preset.is_empty() {
        for spec in d.params.get(&engine).map(Vec::as_slice).unwrap_or_default() {
            let v = num_of(&control(&format!("p_{engine}_{}", spec.name)), spec.default);
            set(&mut params, spec.name.clone(), Value::Num(v));
        }
        for (k, v) in parse_raw_params(&control("params")) {
            set(&mut params, k, v);
        }
        let fx = match control("insertFx") {
            v if v.is_nullish() => String::new(),
            v => to_js_string(&v),
        };
        if d.insert_fx.contains(&fx) {
            fx_params = parse_raw_params(&control("fxParams"));
            insert_fx = Some(fx);
        }
    }
    VoiceConfig {
        macros: (!preset.is_empty()).then(|| read_macros(control)),
        preset,
        engine,
        params,
        insert_fx,
        fx_params,
        send: js_max(0.0, js_min(1.0, num_of(&control("sendLevel"), 0.0))),
        gain: js_max(0.0, num_of(&control("gain"), 0.8)),
        pan: js_max(-1.0, js_min(1.0, num_of(&control("pan"), 0.0))),
    }
}

/// Synth's instruments (registry/audio/synth/node.ts `SYNTH_SOUNDS`): a shaped sound's value
/// with no preset, else the bellows preset it plays.
const SYNTH_PRESETS: [(&str, &str); 14] = [
    ("piano", "dx-epiano"),
    ("organ", "drawbar-organ"),
    ("guitar", "nylon-guitar"),
    ("harp", "harp"),
    ("strings", "cello"),
    ("flute", "concert-flute"),
    ("brass", "brass-section"),
    ("marimba", "marimba"),
    ("kalimba", "kalimba"),
    ("bell", "fm-bell-lead"),
    ("choir", "choir-aah"),
    ("lead", "analog-lead"),
    ("acid", "acid-bass"),
    ("motion", "motion-pad"),
];

/// Synth's `clamp`: `v < lo ? lo : v > hi ? hi : v` (NaN passes through).
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `synthVoiceConfig(ctx.controls)` (registry/audio/synth/node.ts): Synth's few knobs to a voice,
/// a bellows preset or one of four sounds shaped on an engine.
pub fn synth_voice_config(control: &dyn Fn(&str) -> Value) -> VoiceConfig {
    let n = |id: &str, d: f64| num_of(&control(id), d);
    let sound = match control("instrument") {
        v if v.is_nullish() => "sine".to_owned(),
        v => to_js_string(&v),
    };
    let preset = SYNTH_PRESETS.iter().find(|(s, _)| *s == sound).map(|(_, p)| *p);
    let shaped = ["sine", "moog", "pad", "pluck"].contains(&sound.as_str());
    let sound = if shaped || preset.is_some() { sound.as_str() } else { "sine" };
    // -6 dB (the old default) lands near bellows' usual 0.8 level.
    let gain = clamp(1.6 * js_pow(10.0, n("volume", -6.0) / 20.0), 0.0, 2.0);
    let base = |preset: &str, engine: &str, params: Map, macros: Option<Map>| VoiceConfig {
        preset: preset.to_owned(),
        engine: engine.to_owned(),
        params,
        insert_fx: None,
        fx_params: Map::new(),
        macros,
        send: 0.0,
        gain,
        pan: 0.0,
    };
    if let Some(p) = preset {
        return base(p, "va", Map::new(), Some(read_macros(control)));
    }
    let params =
        |pairs: &[(&str, f64)]| -> Map { pairs.iter().map(|(k, v)| ((*k).to_owned(), Value::Num(*v))).collect() };
    let (attack, decay) = (clamp(n("attack", 0.01), 0.001, 10.0), clamp(n("decay", 0.2), 0.001, 10.0));
    let (sustain, release) = (clamp(n("sustain", 0.7), 0.0, 1.0), clamp(n("release", 0.4), 0.001, 10.0));
    let env = [("attack", attack), ("decay", decay), ("sustain", sustain), ("release", release)];
    let cutoff = clamp(n("cutoff", 2000.0), 20.0, 20000.0);
    // The old knob was a filter Q (0.1–30); bellows wants 0–1.
    let resonance = clamp(n("resonance", 1.0) / 12.0, 0.0, 0.95);
    match sound {
        "moog" => {
            let mut p = vec![
                ("shape", 0.0),
                ("detune", 4.0),
                ("sub", 0.35),
                ("filterType", 0.0),
                ("cutoff", js_min(cutoff, 8000.0)),
                ("resonance", resonance),
                ("envAmount", n("filterEnv", 0.5) * 4.0),
                ("fAttack", 0.002),
                ("fDecay", js_max(0.05, decay)),
                ("fSustain", 0.2),
                ("fRelease", release),
            ];
            p.extend(env);
            p.push(("velFilter", 1.0));
            base("", "va", params(&p), None)
        }
        "pad" => {
            let mut p = vec![
                ("shape", 0.0),
                ("detune", clamp(n("detune", 10.0) * 2.0, 0.0, 100.0)),
                ("sub", 0.15),
                ("filterType", 1.0),
                ("cutoff", cutoff),
                ("resonance", 0.1),
                ("envAmount", 0.6),
                ("fAttack", js_max(0.2, attack)),
                ("fDecay", 1.0),
                ("fSustain", 0.6),
                ("fRelease", release),
                ("drift", 0.4),
            ];
            p.extend(env);
            base("", "va", params(&p), None)
        }
        "pluck" => base(
            "",
            "pluck",
            params(&[
                ("damp", clamp(1.0 - n("brightness", 0.5), 0.0, 1.0)),
                ("pickPos", 0.22),
                ("exciteType", 0.0),
                ("decay", clamp(0.4 + (1.0 - n("damping", 0.5)) * 5.0, 0.05, 20.0)),
                ("level", 0.9),
            ]),
            None,
        ),
        _ => {
            let mut p = vec![
                ("shape", 3.0),
                ("detune", 0.0),
                ("sub", 0.0),
                ("filterType", 1.0),
                ("cutoff", 16000.0),
                ("resonance", 0.0),
                ("envAmount", 0.0),
            ];
            p.extend(env);
            p.push(("velLevel", 0.6));
            base("", "va", params(&p), None)
        }
    }
}

/// `paramDefault(engine, name)`: LATCH's own table.
pub fn param_default(engine: &str, name: &str) -> Option<f64> {
    defs().spec(engine, name).map(|s| s.default)
}

/// `isSteppedParam`.
pub fn is_stepped_param(engine: &str, name: &str) -> bool {
    defs().spec(engine, name).is_some_and(|s| s.stepped)
}

/// `presetMacroParams(engine, base, macros)`: the params the dials move, only where they differ.
pub fn preset_macro_params(engine: &str, base: &dyn Fn(&str) -> Option<f64>, macros: &Map) -> Map {
    let d = defs();
    let mut out = Map::new();
    let Some(map) = d.macro_map.get(engine) else { return out };
    for m in &d.macros {
        let amt = match macros.get(m) {
            Some(Value::Num(x)) => *x,
            _ => 0.0,
        };
        if !amt.is_finite() || amt.abs() < 1e-3 {
            continue;
        }
        for (param, exp, k) in map.get(m).map(Vec::as_slice).unwrap_or_default() {
            let spec = d.spec(engine, param);
            let b = match out.get(param) {
                Some(Value::Num(x)) => Some(*x),
                _ => base(param).or(spec.map(|s| s.default)),
            };
            let Some(b) = b else { continue };
            let mut v = if *exp { b * js_pow(*k, amt) } else { b + amt * k * spec.map_or(1.0, |s| s.max - s.min) };
            if let Some(s) = spec {
                v = js_max(s.min, js_min(s.max, v));
            }
            set(&mut out, param.clone(), Value::Num(v));
        }
    }
    out
}

/// `computeParamUpdates(prev, next)`: `[name, value]` of every entry of `next` that `prev` lacks
/// or holds another value for (`!==`).
pub fn param_updates(prev: Option<&Map>, next: &Map) -> Vec<(String, f64)> {
    next.iter()
        .filter_map(|(name, v)| {
            let Value::Num(value) = v else { return None };
            let same = prev.is_some_and(|p| member(p, name) == Member::Num(*value) && !value.is_nan());
            (!same).then(|| (name.clone(), *value))
        })
        .collect()
}

/// `computeParamRemovals(prev, next)`: what `prev` has that `next` doesn't (`!(name in next)`).
pub fn param_removals(prev: Option<&Map>, next: &Map) -> Vec<String> {
    prev.map(|p| p.keys().filter(|k| !has(next, k)).cloned().collect()).unwrap_or_default()
}

/// `sameParams(a, b)`.
pub fn same_params(a: &Map, b: &Map) -> bool {
    a.len() == b.len()
        && a.iter().all(|(k, v)| match (member(b, k), v) {
            (Member::Num(x), Value::Num(y)) => x == *y,
            _ => false,
        })
}

/// `FxConfig`.
#[derive(Debug, Clone, PartialEq)]
pub struct FxConfig {
    pub effect: String,
    pub params: Map,
    pub level: f64,
}

/// `numOf` of fxParams.ts: booleans as 1/0, finite numbers, and non-blank numeric text.
fn fx_num_of(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Bool(b) => return Some(f64::from(u8::from(*b))),
        Value::Num(x) => *x,
        Value::Str(s) if !js_trim(s).is_empty() => string_to_number(s),
        _ => return None,
    };
    n.is_finite().then_some(n)
}

/// `resolveFxConfig(effects, read)`, `read` a wired input before its control.
pub fn resolve_fx_config(effects: &[&str], read: &dyn Fn(&str) -> Value) -> FxConfig {
    let d = defs();
    let effect = match read("effect") {
        Value::Str(s) if effects.contains(&s.as_str()) => s,
        _ => effects[0].to_owned(),
    };
    let mut params = Map::new();
    for spec in d.effects.get(&effect).map(Vec::as_slice).unwrap_or_default() {
        let x = match fx_num_of(&read(&format!("fx_{effect}_{}", spec.name))) {
            None => spec.default,
            Some(v) => js_min(spec.max, js_max(spec.min, v)),
        };
        set(&mut params, spec.name.clone(), Value::Num(if spec.stepped { js_round(x) } else { x }));
    }
    let level = fx_num_of(&read("level")).map_or(1.0, |lv| js_min(2.0, js_max(0.0, lv)));
    FxConfig { effect, params, level }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nums(m: &Map) -> Vec<(String, f64)> {
        m.iter().map(|(k, v)| (k.clone(), if let Value::Num(x) = v { *x } else { f64::NAN })).collect()
    }

    #[test]
    fn raw_params_read_as_the_typescript_reads_them() {
        let p = parse_raw_params(&Value::from(" b=1, 2=0x10 ;\n a = 3e1 , c=, d=x, =4, __proto__=5, e=Infinity "));
        assert_eq!(nums(&p), [("2".into(), 16.0), ("b".into(), 1.0), ("a".into(), 30.0)]);
        let p = parse_raw_params(&Value::from(r#"{"z": 1, "1": "2", "y": true}"#));
        assert_eq!(nums(&p), [("1".into(), 2.0), ("z".into(), 1.0)]);
        assert!(parse_raw_params(&Value::from("{bad")).is_empty());
        assert!(parse_raw_params(&Value::Num(5.0)).is_empty());
    }

    #[test]
    fn inherited_names_count_as_present() {
        let mut prev = Map::new();
        prev.insert("toString".into(), Value::Num(1.0));
        prev.insert("x".into(), Value::Num(1.0));
        assert_eq!(param_removals(Some(&prev), &Map::new()), ["x"]);
        assert_eq!(param_updates(Some(&Map::new()), &prev).len(), 2);
    }
}
