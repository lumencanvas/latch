//! A flow from a `.latch` v2 document (`services/fileFormat.ts`, `services/flowDoc.ts`
//! `docToFlowState`): its nodes with their saved controls, and its wires. Layout is ignored.

use latch_value::{Map, Value};
use serde_json::Value as J;
use std::collections::HashSet;

/// The newest document format this core reads (`FORMAT_VERSION`).
pub const FORMAT_VERSION: u64 = 2;

#[derive(Debug, Clone)]
pub struct FlowNode {
    pub id: String,
    /// The registry id (`nodeType`).
    pub ty: String,
    /// The node's data version when saved.
    pub version: u32,
    /// Saved control values, in file order.
    pub controls: Map,
    /// A label the user gave it (`layout.nodes[id].label`); otherwise it shows its definition's name.
    pub label: Option<String>,
}

#[derive(Debug, Clone)]
pub struct FlowEdge {
    pub id: String,
    pub source: String,
    /// Empty when the endpoint names no port; such a wire carries nothing.
    pub source_port: String,
    pub target: String,
    pub target_port: String,
}

/// A subflow's port: its id, the Subflow Input or Output node that makes it, and its type.
#[derive(Debug, Clone)]
pub struct Port {
    pub id: String,
    pub node_id: String,
    pub ty: String,
}

#[derive(Debug, Clone)]
pub struct Flow {
    pub id: String,
    pub name: String,
    /// `kind: 'subflow'`: other flows can run it.
    pub is_subflow: bool,
    /// A subflow's ports (`ports.inputs`, `ports.outputs`), as a file loads them
    /// (`normalizeV2Doc`): records with a string id and nodeId, a type that isn't a string read
    /// as `any`.
    pub inputs: Vec<Port>,
    pub outputs: Vec<Port>,
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
    /// Edges dropped because an end names no node in the flow (`validateDocument`).
    pub dropped_edges: Vec<String>,
}

/// `parseEndpoint`: `"node:port"`, split at the last `:`.
pub fn parse_endpoint(ep: &str) -> (&str, &str) {
    match ep.rfind(':') {
        Some(i) => (&ep[..i], &ep[i + 1..]),
        None => (ep, ""),
    }
}

/// `savedVersion`: an integer of 1 or more (`2.0` counts), anything else reads as 1.
fn saved_version(v: &J) -> u32 {
    match v.as_f64() {
        Some(f) if f >= 1.0 && f.fract() == 0.0 && f <= f64::from(u32::MAX) => f as u32,
        _ => 1,
    }
}

/// Why a file or flow couldn't be loaded. The text of each (`Display`) is what the CLI prints.
#[derive(Debug, Clone, PartialEq)]
pub enum LoadError {
    /// Not a `latch-flow` document.
    NotLatch,
    /// No numeric `formatVersion`.
    NoFormatVersion,
    /// Saved by a newer LATCH than this core reads.
    NewerFormat { version: f64, supported: u32 },
    /// Broken structure: a node without an id or type, a repeated id, controls that aren't an
    /// object, no flow section, an empty `exportedFlows`.
    Malformed(String),
    /// A node saved at an older data version than its definition's: the TypeScript side migrates
    /// it on load, and the native core doesn't have that node's migration yet.
    NeedsMigration { node: String, ty: String, saved: u32, current: u32 },
}

impl std::fmt::Display for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LoadError::NotLatch => write!(f, "not a latch-flow document"),
            LoadError::NoFormatVersion => write!(f, "missing numeric formatVersion"),
            LoadError::NewerFormat { version, supported } => {
                write!(f, "formatVersion {version} is newer than supported ({supported})")
            }
            LoadError::Malformed(why) => f.write_str(why),
            LoadError::NeedsMigration { node, ty, saved, current } => write!(
                f,
                "node {node} ({ty}) was saved at data version {saved}, current is {current}: it needs a migration the native core doesn't have yet"
            ),
        }
    }
}

impl std::error::Error for LoadError {}

impl From<LoadError> for String {
    fn from(e: LoadError) -> String {
        e.to_string()
    }
}

/// Keys a file's controls never set (`RESERVED_DATA_KEYS` in flowDoc.ts).
const RESERVED: [&str; 5] = ["nodeType", "label", "definition", "_unknownType", "_savedVersion"];

impl Flow {
    /// Read a v2 document. Structural problems (wrong format, a newer format version, missing or
    /// duplicate node ids, controls that aren't an object) are errors, as `unimportable` makes them.
    pub fn from_doc(doc: &J) -> Result<Flow, LoadError> {
        let bad = |why: String| Err(LoadError::Malformed(why));
        if doc["format"] != "latch-flow" {
            return Err(LoadError::NotLatch);
        }
        // Any number, as `validateFlowDoc` takes it (`2.0` is 2).
        let fv = doc["formatVersion"].as_f64().ok_or(LoadError::NoFormatVersion)?;
        if fv > FORMAT_VERSION as f64 {
            return Err(LoadError::NewerFormat { version: fv, supported: FORMAT_VERSION as u32 });
        }
        let flow = &doc["flow"];
        if !flow.is_object() {
            return bad("missing flow section".into());
        }
        let mut seen = HashSet::new();
        let mut nodes = Vec::new();
        for n in flow["nodes"].as_array().map(Vec::as_slice).unwrap_or_default() {
            let (Some(id), Some(ty)) = (n["id"].as_str(), n["type"].as_str()) else {
                return bad(format!("node missing id/type: {n}"));
            };
            if id.is_empty() || ty.is_empty() {
                return bad(format!("node missing id/type: {n}"));
            }
            if !seen.insert(id.to_owned()) {
                return bad(format!("duplicate node id: {id}"));
            }
            if !n["controls"].is_object() {
                return bad(format!("node {id} controls is not a plain object"));
            }
            // Plain JSON, as JSON.parse reads a saved file (its key order too), not the test
            // vectors' tagged encoding: a saved `{"$num": "5"}` is an object.
            let mut controls =
                match latch_value::json::parse(&n["controls"].to_string()).map_err(LoadError::Malformed)? {
                    latch_value::Value::Object(m) => std::sync::Arc::unwrap_or_clone(m),
                    _ => return bad(format!("node {id} controls is not a plain object")),
                };
            controls.retain(|k, _| !RESERVED.contains(&k.as_str()));
            let version = saved_version(&n["version"]);
            let label = doc["layout"]["nodes"][id]["label"].as_str().map(str::to_owned);
            nodes.push(FlowNode { id: id.to_owned(), ty: ty.to_owned(), version, controls, label });
        }
        let mut edges = Vec::new();
        let mut dropped_edges = Vec::new();
        for e in flow["edges"].as_array().map(Vec::as_slice).unwrap_or_default() {
            let id = e["id"].as_str().unwrap_or("<no-id>").to_owned();
            let (source, source_port) = parse_endpoint(e["from"].as_str().unwrap_or(""));
            let (target, target_port) = parse_endpoint(e["to"].as_str().unwrap_or(""));
            if !seen.contains(source) || !seen.contains(target) {
                dropped_edges.push(id);
                continue;
            }
            edges.push(FlowEdge {
                id,
                source: source.to_owned(),
                source_port: source_port.to_owned(),
                target: target.to_owned(),
                target_port: target_port.to_owned(),
            });
        }
        let ports = |list: &J| -> Vec<Port> {
            list.as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .filter_map(|p| {
                    Some(Port {
                        id: p["id"].as_str()?.to_owned(),
                        node_id: p["nodeId"].as_str()?.to_owned(),
                        ty: p["type"].as_str().unwrap_or("any").to_owned(),
                    })
                })
                .collect()
        };
        Ok(Flow {
            id: flow["id"].as_str().unwrap_or("").to_owned(),
            name: flow["name"].as_str().unwrap_or("").to_owned(),
            is_subflow: flow["kind"] == "subflow",
            inputs: ports(&flow["ports"]["inputs"]),
            outputs: ports(&flow["ports"]["outputs"]),
            nodes,
            edges,
            dropped_edges,
        })
    }

    /// The text of a `.latch` file as JSON, read as `JSON.parse` reads it: an escaped lone surrogate
    /// (`JSON.stringify` writes one for half an emoji) is U+FFFD, as everywhere native, where
    /// serde_json would refuse the whole file.
    pub fn parse_text(text: &str) -> Result<J, LoadError> {
        match serde_json::from_str(text) {
            Ok(doc) => Ok(doc),
            Err(e) => match latch_value::json::parse(text) {
                Ok(v) => Ok(to_json(&v)),
                Err(_) => Err(LoadError::Malformed(format!("not JSON: {e}"))),
            },
        }
    }

    /// A `.latch` file: one document, or several (`exportedFlows`, as a flow that runs subflows is
    /// saved). Gives the flow to run (`activeFlowId`, else the first) and the file's subflows.
    pub fn from_file(doc: &J) -> Result<(Flow, Vec<Flow>), LoadError> {
        let Some(docs) = doc["exportedFlows"].as_array() else { return Ok((Flow::from_doc(doc)?, Vec::new())) };
        let mut flows = docs.iter().map(Flow::from_doc).collect::<Result<Vec<_>, _>>()?;
        if flows.is_empty() {
            return Err(LoadError::Malformed("exportedFlows is empty".into()));
        }
        let active = doc["activeFlowId"].as_str();
        let main = flows.iter().position(|f| Some(f.id.as_str()) == active).unwrap_or(0);
        let main = flows.remove(main);
        Ok((main, flows.into_iter().filter(|f| f.is_subflow).collect()))
    }

    /// The node types used, in first-use order.
    pub fn node_types(&self) -> Vec<&str> {
        let mut seen = HashSet::new();
        self.nodes.iter().map(|n| n.ty.as_str()).filter(|t| seen.insert(*t)).collect()
    }
}

impl FlowNode {
    /// A control as saved, or `undefined`.
    pub fn control(&self, id: &str) -> &Value {
        self.controls.get(id).unwrap_or(&latch_value::UNDEFINED)
    }
}

/// A parsed JSON value as serde_json's (only JSON's own kinds occur).
fn to_json(v: &Value) -> J {
    match v {
        Value::Bool(b) => J::Bool(*b),
        Value::Num(n) => serde_json::Number::from_f64(*n).map_or(J::Null, J::Number),
        Value::Str(s) => J::String(s.clone()),
        Value::Array(a) => J::Array(a.iter().map(to_json).collect()),
        Value::Object(m) => J::Object(m.iter().map(|(k, v)| (k.clone(), to_json(v))).collect()),
        _ => J::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(nodes: J, edges: J) -> J {
        json!({"format": "latch-flow", "formatVersion": 2, "flow": {"id": "f", "name": "n", "nodes": nodes, "edges": edges}})
    }

    #[test]
    fn half_an_emoji_in_a_file_loads_as_json_parse_reads_it() {
        let text = r#"{"format": "latch-flow", "formatVersion": 2, "flow": {"id": "f", "name": "f",
            "nodes": [{"id": "a", "type": "constant", "controls": {"value": "x\ud83dy", "n": -0.0}}], "edges": []}}"#;
        assert!(serde_json::from_str::<J>(text).is_err(), "the case serde_json refuses");
        let flow = Flow::from_doc(&Flow::parse_text(text).unwrap()).unwrap();
        assert_eq!(flow.nodes[0].controls.get("value"), Some(&Value::from("x\u{FFFD}y")));
        assert!(matches!(flow.nodes[0].controls.get("n"), Some(Value::Num(n)) if n.is_sign_negative()));
        assert!(matches!(Flow::parse_text("{"), Err(LoadError::Malformed(_))));
    }

    #[test]
    fn saved_controls_are_plain_json() {
        // The vectors' tagged encoding means nothing in a saved file; key order is JSON.parse's.
        let mut d = doc(json!([{"id": "a", "type": "t", "controls": {"x": {"$num": "5"}, "b": 1, "2": 2}}]), json!([]));
        d["formatVersion"] = json!(2.0);
        let f = Flow::from_doc(&d).unwrap();
        let c = &f.nodes[0].controls;
        assert_eq!(c.keys().collect::<Vec<_>>(), ["2", "x", "b"]);
        assert!(matches!(&c["x"], latch_value::Value::Object(m) if m.contains_key("$num")));
    }

    #[test]
    fn endpoints_split_at_the_last_colon() {
        assert_eq!(parse_endpoint("a:b:out"), ("a:b", "out"));
        assert_eq!(parse_endpoint("a:"), ("a", ""));
        assert_eq!(parse_endpoint("a"), ("a", ""));
    }

    #[test]
    fn structural_problems_are_errors() {
        let mut d = doc(json!([]), json!([]));
        d["format"] = json!("other");
        assert!(Flow::from_doc(&d).is_err());
        let mut d = doc(json!([]), json!([]));
        d["formatVersion"] = json!(3);
        assert_eq!(Flow::from_doc(&d).unwrap_err(), LoadError::NewerFormat { version: 3.0, supported: 2 });
        assert_eq!(Flow::from_doc(&d).unwrap_err().to_string(), "formatVersion 3 is newer than supported (2)");
        let n = json!({"id": "a", "type": "lfo", "controls": {}});
        assert!(
            matches!(Flow::from_doc(&doc(json!([n, n]), json!([]))), Err(LoadError::Malformed(m)) if m.contains("duplicate"))
        );
        let bad = json!({"id": "a", "type": "lfo", "controls": []});
        assert!(Flow::from_doc(&doc(json!([bad]), json!([]))).is_err());
    }

    #[test]
    fn dangling_wires_drop_and_reserved_keys_go() {
        let nodes = json!([
            {"id": "a", "type": "lfo", "controls": {"frequency": 2, "label": "x", "nodeType": "lfo"}},
            {"id": "b", "type": "smooth", "version": 3, "controls": {}}
        ]);
        let edges = json!([
            {"id": "e1", "from": "a:value", "to": "b:value"},
            {"id": "e2", "from": "ghost:value", "to": "b:value"}
        ]);
        let f = Flow::from_doc(&doc(nodes, edges)).unwrap();
        assert_eq!(f.edges.len(), 1);
        assert_eq!(f.dropped_edges, ["e2"]);
        assert_eq!(f.nodes[0].controls.keys().collect::<Vec<_>>(), ["frequency"]);
        assert_eq!(f.nodes[0].version, 1, "a missing version reads as 1");
        assert_eq!(f.nodes[1].version, 3);
        for (v, want) in [(json!(0), 1), (json!(2.0), 2), (json!(2.5), 1), (json!(-3), 1), (json!("4"), 1)] {
            assert_eq!(saved_version(&v), want, "{v}");
        }
    }
}
