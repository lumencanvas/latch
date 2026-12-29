//! The bellows nodes' tables (`native/defs/bellows.json`, written by
//! tests/unit/docs/nativeDefs.test.ts): LATCH's engine and effect surfaces
//! (`bellows-instrument/engineParams.ts`, `bellows-fx/fxParams.ts`) and bellowsjs's presets and
//! engine catalog, as bellowsManager reads them.

use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

/// A param of an engine or effect surface: its range, default, and whether it is set, never
/// glided (a mode index, a toggle).
#[derive(Debug, Clone)]
pub struct Spec {
    pub name: String,
    pub min: f64,
    pub max: f64,
    pub default: f64,
    pub stepped: bool,
}

/// A bellowsjs preset (`getPreset`).
#[derive(Debug, Clone)]
pub struct Preset {
    pub engine_id: String,
    pub params: Map,
    /// Its insert chain, each effect with its params when it has any.
    pub fx: Vec<(String, Option<Map>)>,
    pub gain: Option<f64>,
}

/// `[param, 'exp' | 'lin', amount]`.
pub type MacroTarget = (String, bool, f64);

#[derive(Debug)]
pub struct Defs {
    pub engines: Vec<String>,
    pub params: HashMap<String, Vec<Spec>>,
    /// LATCH's preset ids (`PRESETS`) and bellows' preset behind each (`null` where bellows has none).
    pub presets: Vec<(String, Option<Preset>)>,
    pub insert_fx: Vec<String>,
    pub macros: Vec<String>,
    /// Engine → macro → its targets (`MACRO_MAP`); `true` in a target is `exp`.
    pub macro_map: HashMap<String, HashMap<String, Vec<MacroTarget>>>,
    pub effects: HashMap<String, Vec<Spec>>,
    /// bellowsjs's `listEngines()`: each engine's params and defaults, in its order.
    pub catalog: HashMap<String, Vec<(String, f64)>>,
}

impl Defs {
    pub fn spec(&self, engine: &str, name: &str) -> Option<&Spec> {
        self.params.get(engine)?.iter().find(|p| p.name == name)
    }

    pub fn preset(&self, id: &str) -> Option<&Preset> {
        self.presets.iter().find(|(p, _)| p == id).and_then(|(_, b)| b.as_ref())
    }

    pub fn is_preset(&self, id: &str) -> bool {
        self.presets.iter().any(|(p, _)| p == id)
    }
}

fn num(v: &Value) -> f64 {
    match v {
        Value::Num(x) => *x,
        other => panic!("bellows.json: a number, not {other:?}"),
    }
}

fn str(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        other => panic!("bellows.json: a string, not {other:?}"),
    }
}

fn arr(v: &Value) -> &[Value] {
    match v {
        Value::Array(a) => a,
        other => panic!("bellows.json: an array, not {other:?}"),
    }
}

fn obj(v: &Value) -> &Map {
    match v {
        Value::Object(m) => m,
        other => panic!("bellows.json: an object, not {other:?}"),
    }
}

fn specs(v: &Value) -> HashMap<String, Vec<Spec>> {
    obj(v)
        .iter()
        .map(|(k, list)| {
            let list = arr(list)
                .iter()
                .map(|s| {
                    let s = arr(s);
                    Spec {
                        name: str(&s[0]),
                        min: num(&s[1]),
                        max: num(&s[2]),
                        default: num(&s[3]),
                        stepped: s[4] == Value::Bool(true),
                    }
                })
                .collect();
            (k.clone(), list)
        })
        .collect()
}

pub fn defs() -> &'static Defs {
    static DEFS: OnceLock<Defs> = OnceLock::new();
    DEFS.get_or_init(|| {
        let j: serde_json::Value =
            serde_json::from_str(include_str!("../../../../defs/bellows.json")).expect("bellows.json");
        let v = latch_value::tagged::decode(&j).expect("bellows.json is tagged JSON");
        let d = obj(&v);
        let presets = arr(&d["presets"])
            .iter()
            .map(|p| {
                let p = obj(p);
                let b = match &p["bellows"] {
                    Value::Null => None,
                    b => {
                        let b = obj(b);
                        Some(Preset {
                            engine_id: str(&b["engineId"]),
                            params: obj(&b["params"]).clone(),
                            fx: arr(&b["fx"])
                                .iter()
                                .map(|f| {
                                    let f = obj(f);
                                    (str(&f["effectId"]), f.get("params").map(|p| obj(p).clone()))
                                })
                                .collect(),
                            gain: b.get("gain").map(num),
                        })
                    }
                };
                (str(&p["id"]), b)
            })
            .collect();
        let macro_map = obj(&d["macroMap"])
            .iter()
            .map(|(engine, m)| {
                let m = obj(m)
                    .iter()
                    .map(|(macro_id, targets)| {
                        let t = arr(targets)
                            .iter()
                            .map(|t| {
                                let t = arr(t);
                                (str(&t[0]), str(&t[1]) == "exp", num(&t[2]))
                            })
                            .collect();
                        (macro_id.clone(), t)
                    })
                    .collect();
                (engine.clone(), m)
            })
            .collect();
        let catalog = obj(&d["catalog"])
            .iter()
            .map(|(e, ps)| {
                let ps = arr(ps)
                    .iter()
                    .map(|p| {
                        let p = arr(p);
                        (str(&p[0]), num(&p[1]))
                    })
                    .collect();
                (e.clone(), ps)
            })
            .collect();
        Defs {
            engines: arr(&d["engines"]).iter().map(str).collect(),
            params: specs(&d["params"]),
            presets,
            insert_fx: arr(&d["insertFx"]).iter().map(str).collect(),
            macros: arr(&d["macros"]).iter().map(str).collect(),
            macro_map,
            effects: specs(&d["effects"]),
            catalog,
        }
    })
}
