//! Node definitions as data (RUST_REWORK_PLAN_2026-12.md §3.3). Definitions are written once, in
//! each node's TypeScript `node.ts`; `npm run docs:native` writes `native/defs/nodes.json` from
//! them, and `tests/unit/docs/nativeDefs.test.ts` fails while that file is stale. This crate
//! embeds it, so the native core knows every node's ports, controls and data version.

use latch_value::tagged::decode;
use latch_value::{Map, Value};
use serde_json::Value as J;
use std::sync::LazyLock;

#[derive(Debug, Clone)]
pub struct Port {
    pub id: String,
    /// The port's data type: `number`, `string`, `trigger`, `texture`, `any`, ...
    pub ty: String,
    /// An input that collects every wire into an array, instead of the last wire winning.
    pub multiple: bool,
    /// An input read from the previous frame, so a wire into it may close a loop.
    pub feedback: bool,
}

#[derive(Debug, Clone)]
pub struct Control {
    pub id: String,
    /// The control's widget type: `number`, `slider`, `select`, `text`, `toggle`, ...
    pub ty: String,
    /// `undefined` when the definition gives none.
    pub default: Value,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    /// A select's option values.
    pub options: Vec<Value>,
    /// A password field (`props.type: 'password'`): a secret, which no preset or scene takes.
    pub password: bool,
}

#[derive(Debug, Clone)]
pub struct NodeDef {
    pub id: String,
    /// The display name, which is also a new node's label.
    pub name: String,
    pub category: String,
    /// Node-data schema version; saved data from an older one is migrated (`migrate` in node.ts).
    pub data_version: u32,
    /// Capabilities the node needs (`requires` in node.ts): `camera`, `webgpu`, `network`, ...
    pub requires: Vec<String>,
    pub inputs: Vec<Port>,
    pub outputs: Vec<Port>,
    pub controls: Vec<Control>,
}

impl NodeDef {
    pub fn input(&self, id: &str) -> Option<&Port> {
        self.inputs.iter().find(|p| p.id == id)
    }

    pub fn control(&self, id: &str) -> Option<&Control> {
        self.controls.iter().find(|c| c.id == id)
    }

    /// The controls a new node starts with: every control that has a default.
    pub fn default_controls(&self) -> Map {
        self.controls
            .iter()
            .filter(|c| c.default != Value::Undefined)
            .map(|c| (c.id.clone(), c.default.clone()))
            .collect()
    }
}

static SOURCE: &str = include_str!("../../../defs/nodes.json");

static DEFS: LazyLock<Vec<NodeDef>> = LazyLock::new(|| parse(SOURCE).expect("native/defs/nodes.json"));

/// Every node definition, sorted by id.
pub fn all() -> &'static [NodeDef] {
    &DEFS
}

pub fn get(id: &str) -> Option<&'static NodeDef> {
    let defs = all();
    if let Ok(i) = defs.binary_search_by(|d| d.id.as_str().cmp(id)) {
        return Some(&defs[i]);
    }
    EXTRA.read().unwrap_or_else(|e| e.into_inner()).iter().copied().find(|d| d.id == id)
}

/// Definitions added at run time: custom nodes' (`custom-nodes/<package>/definition.json`). Kept
/// for the life of the process, as the built-in ones are.
static EXTRA: std::sync::RwLock<Vec<&'static NodeDef>> = std::sync::RwLock::new(Vec::new());

/// A definition added at run time, found by [`get`] from now on. An id a built-in node or an
/// earlier addition has is refused: the built-in keeps it.
pub fn add(def: NodeDef) -> Result<(), String> {
    if all().iter().any(|d| d.id == def.id) {
        return Err(format!("\"{}\" is a built-in node's id", def.id));
    }
    let mut extra = EXTRA.write().unwrap_or_else(|e| e.into_inner());
    if extra.iter().any(|d| d.id == def.id) {
        return Err(format!("\"{}\" is already defined", def.id));
    }
    extra.push(Box::leak(Box::new(def)));
    Ok(())
}

/// A definition added at run time, or put in the place of an earlier addition of its id (a custom
/// node edited in the app): found by [`get`] from now on. The earlier one stays valid for what
/// still holds it (a graph built from it, until it's built again). A built-in node's id is refused.
pub fn replace(def: NodeDef) -> Result<(), String> {
    if all().iter().any(|d| d.id == def.id) {
        return Err(format!("\"{}\" is a built-in node's id", def.id));
    }
    let mut extra = EXTRA.write().unwrap_or_else(|e| e.into_inner());
    let def: &'static NodeDef = Box::leak(Box::new(def));
    match extra.iter().position(|d| d.id == def.id) {
        Some(i) => extra[i] = def,
        None => extra.push(def),
    }
    Ok(())
}

/// A definition as the app writes one (`NodeDefinition`: a custom node's `definition.json`),
/// read as `npm run docs:native` reads the built-in ones: each control's `props.min`, `max` and
/// `step`, a select's option values, a password field; the data version is `dataVersion` (a
/// custom node has no `migrate`), 1 when it says none.
pub fn from_app(j: &J) -> Result<NodeDef, String> {
    let ports = |key: &str| -> Result<Vec<Port>, String> {
        match j.get(key) {
            None | Some(J::Null) => Ok(Vec::new()),
            Some(list) => ports(list),
        }
    };
    let controls = match j.get("controls") {
        None | Some(J::Null) => Vec::new(),
        Some(J::Array(list)) => list
            .iter()
            .map(|c| {
                let props = c.get("props").cloned().unwrap_or(J::Null);
                let num = |k: &str| props.get(k).and_then(J::as_f64);
                Ok(Control {
                    id: string(c, "id")?,
                    ty: string(c, "type")?,
                    default: c.get("default").map(decode).transpose()?.unwrap_or(Value::Undefined),
                    min: num("min"),
                    max: num("max"),
                    step: num("step"),
                    password: props.get("type").and_then(J::as_str) == Some("password"),
                    options: match props.get("options") {
                        Some(J::Array(opts)) => opts
                            .iter()
                            .map(|o| decode(o.get("value").filter(|_| o.is_object()).unwrap_or(o)))
                            .collect::<Result<_, _>>()?,
                        _ => Vec::new(),
                    },
                })
            })
            .collect::<Result<_, String>>()?,
        Some(_) => return Err("controls must be an array".into()),
    };
    Ok(NodeDef {
        id: string(j, "id")?,
        name: string(j, "name")?,
        category: j.get("category").and_then(J::as_str).unwrap_or("custom").to_owned(),
        data_version: j.get("dataVersion").and_then(J::as_u64).and_then(|v| u32::try_from(v).ok()).unwrap_or(1),
        requires: Vec::new(),
        inputs: ports("inputs")?,
        outputs: ports("outputs")?,
        controls,
    })
}

fn string(j: &J, key: &str) -> Result<String, String> {
    j[key].as_str().map(str::to_owned).ok_or_else(|| format!("missing {key} in {j}"))
}

fn ports(j: &J) -> Result<Vec<Port>, String> {
    j.as_array()
        .ok_or("ports must be an array")?
        .iter()
        .map(|p| {
            Ok(Port {
                id: string(p, "id")?,
                ty: string(p, "type")?,
                multiple: p["multiple"] == J::Bool(true),
                feedback: p["feedback"] == J::Bool(true),
            })
        })
        .collect()
}

fn number(j: &J, key: &str) -> Result<Option<f64>, String> {
    match j.get(key) {
        None => Ok(None),
        Some(v) => match decode(v)? {
            Value::Num(n) => Ok(Some(n)),
            other => Err(format!("{key} is {other:?}")),
        },
    }
}

fn control(j: &J) -> Result<Control, String> {
    Ok(Control {
        id: string(j, "id")?,
        ty: string(j, "type")?,
        default: j.get("default").map(decode).transpose()?.unwrap_or(Value::Undefined),
        min: number(j, "min")?,
        max: number(j, "max")?,
        step: number(j, "step")?,
        password: j.get("password").and_then(J::as_bool).unwrap_or(false),
        options: match j.get("options") {
            Some(J::Array(opts)) => opts.iter().map(decode).collect::<Result<_, _>>()?,
            _ => Vec::new(),
        },
    })
}

pub fn parse(source: &str) -> Result<Vec<NodeDef>, String> {
    let doc: J = serde_json::from_str(source).map_err(|e| e.to_string())?;
    doc.as_array()
        .ok_or("the definitions file must be an array")?
        .iter()
        .map(|n| {
            Ok(NodeDef {
                id: string(n, "id")?,
                name: string(n, "name")?,
                category: string(n, "category")?,
                data_version: n["dataVersion"].as_u64().and_then(|v| u32::try_from(v).ok()).ok_or("dataVersion")?,
                requires: match n.get("requires") {
                    Some(J::Array(r)) => r.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect(),
                    _ => Vec::new(),
                },
                inputs: ports(&n["inputs"])?,
                outputs: ports(&n["outputs"])?,
                controls: n["controls"].as_array().ok_or("controls")?.iter().map(control).collect::<Result<_, _>>()?,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_embedded_definitions_parse_sorted_and_unique() {
        let defs = all();
        assert!(defs.len() > 300, "only {} definitions", defs.len());
        assert!(defs.windows(2).all(|w| w[0].id < w[1].id), "ids must be sorted and unique");
    }

    #[test]
    fn a_custom_definition_is_read_as_the_app_writes_it_and_found_after_the_built_ins() {
        let j: J = serde_json::from_str(
            r#"{"id":"my-double","name":"Double","category":"custom","version":"1.0.0",
                "inputs":[{"id":"in","type":"number","label":"In"}],
                "outputs":[{"id":"out","type":"number","label":"Out"}],
                "controls":[{"id":"factor","type":"slider","label":"Factor","default":2,"props":{"min":0,"max":10,"step":0.5}},
                            {"id":"mode","type":"select","default":"a","props":{"options":[{"label":"A","value":"a"},"b"]}}]}"#,
        )
        .unwrap();
        let def = from_app(&j).unwrap();
        assert_eq!(def.data_version, 1);
        assert_eq!(def.control("factor").and_then(|c| c.max), Some(10.0));
        assert_eq!(def.control("mode").map(|c| c.options.clone()), Some(vec![Value::from("a"), Value::from("b")]));
        assert!(get("my-double").is_none());
        add(def).unwrap();
        assert_eq!(get("my-double").map(|d| d.name.as_str()), Some("Double"));
        let lfo = from_app(&serde_json::json!({"id": "lfo", "name": "Mine"})).unwrap();
        assert!(add(lfo).is_err(), "a built-in's id stays the built-in's");
        assert_eq!(get("lfo").map(|d| d.name.as_str()), Some("LFO"));
    }

    #[test]
    fn an_edited_custom_definition_takes_the_place_of_the_earlier_one() {
        let def = |name: &str, out: &str| {
            from_app(&serde_json::json!({"id": "my-edited", "name": name, "outputs": [{"id": out, "type": "number"}]}))
                .unwrap()
        };
        replace(def("First", "a")).unwrap();
        let first = get("my-edited").unwrap();
        replace(def("Second", "b")).unwrap();
        let second = get("my-edited").unwrap();
        assert_eq!((second.name.as_str(), second.outputs[0].id.as_str()), ("Second", "b"));
        // What was built from the first still reads it.
        assert_eq!(first.outputs[0].id, "a");
        assert!(add(def("Third", "c")).is_err(), "add still refuses an id it has");
        assert!(replace(from_app(&serde_json::json!({"id": "lfo", "name": "Mine"})).unwrap()).is_err());
        assert_eq!(get("lfo").map(|d| d.name.as_str()), Some("LFO"));
    }

    #[test]
    fn lookups_and_defaults() {
        let lfo = get("lfo").expect("lfo");
        assert_eq!(lfo.category, "timing");
        assert_eq!(lfo.control("waveform").map(|c| c.options.len()), Some(4));
        assert_eq!(lfo.default_controls().get("frequency"), Some(&Value::Num(1.0)));
        assert!(get("no-such-node").is_none());
    }
}
