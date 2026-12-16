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
    defs.binary_search_by(|d| d.id.as_str().cmp(id)).ok().map(|i| &defs[i])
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
    fn lookups_and_defaults() {
        let lfo = get("lfo").expect("lfo");
        assert_eq!(lfo.category, "timing");
        assert_eq!(lfo.control("waveform").map(|c| c.options.len()), Some(4));
        assert_eq!(lfo.default_controls().get("frequency"), Some(&Value::Num(1.0)));
        assert!(get("no-such-node").is_none());
    }
}
