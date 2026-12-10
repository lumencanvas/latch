//! A flow from a `.latch` v2 document (`services/fileFormat.ts`, `services/flowDoc.ts`
//! `docToFlowState`): its nodes with their saved controls, and its wires. Layout is ignored.

use latch_value::tagged::decode_map;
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

#[derive(Debug, Clone)]
pub struct Flow {
    pub id: String,
    pub name: String,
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

/// Keys a file's controls never set (`RESERVED_DATA_KEYS` in flowDoc.ts).
const RESERVED: [&str; 4] = ["nodeType", "label", "definition", "_unknownType"];

impl Flow {
    /// Read a v2 document. Structural problems (wrong format, a newer format version, missing or
    /// duplicate node ids, controls that aren't an object) are errors, as `unimportable` makes them.
    pub fn from_doc(doc: &J) -> Result<Flow, String> {
        if doc["format"] != "latch-flow" {
            return Err("not a latch-flow document".into());
        }
        let fv = doc["formatVersion"].as_u64().ok_or("missing numeric formatVersion")?;
        if fv > FORMAT_VERSION {
            return Err(format!("formatVersion {fv} is newer than supported ({FORMAT_VERSION})"));
        }
        let flow = &doc["flow"];
        if !flow.is_object() {
            return Err("missing flow section".into());
        }
        let mut seen = HashSet::new();
        let mut nodes = Vec::new();
        for n in flow["nodes"].as_array().map(Vec::as_slice).unwrap_or_default() {
            let (Some(id), Some(ty)) = (n["id"].as_str(), n["type"].as_str()) else {
                return Err(format!("node missing id/type: {n}"));
            };
            if id.is_empty() || ty.is_empty() {
                return Err(format!("node missing id/type: {n}"));
            }
            if !seen.insert(id.to_owned()) {
                return Err(format!("duplicate node id: {id}"));
            }
            if !n["controls"].is_object() {
                return Err(format!("node {id} controls is not a plain object"));
            }
            let mut controls = decode_map(&n["controls"])?;
            controls.retain(|k, _| !RESERVED.contains(&k.as_str()));
            let version = n["version"].as_u64().and_then(|v| u32::try_from(v).ok()).unwrap_or(1);
            nodes.push(FlowNode { id: id.to_owned(), ty: ty.to_owned(), version, controls });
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
        Ok(Flow {
            id: flow["id"].as_str().unwrap_or("").to_owned(),
            name: flow["name"].as_str().unwrap_or("").to_owned(),
            nodes,
            edges,
            dropped_edges,
        })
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
