//! Subflow expansion: `engine/expandGraph.ts`. Before the engine sorts a flow, every Subflow
//! instance is replaced by the nodes of the subflow it names, under ids qualified by the instance
//! (`instance/inner`, nested `a/b/c`), so two instances never share state. Wires into an
//! instance's port go into that port's Subflow Input (port `value`); wires out of one come from its
//! Subflow Output. A Replicator runs its subflow `count` times (`rep#k/inner`) and stays in the
//! graph to gather each output into a list, from inputs `port#k`.
//!
//! The order of the nodes and wires it makes is the TypeScript order: it decides the run order
//! and which wire wins.

use crate::flow::{Flow, FlowEdge, FlowNode};
use latch_value::number::{js_max, js_min, js_round, to_number};
use latch_value::{Map, Value};

pub const SUBFLOW_INSTANCE_TYPE: &str = "subflow";
pub const REPLICATOR_TYPE: &str = "replicator";
pub const COPY_INDEX_TYPE: &str = "copy-index";
/// Most copies a Replicator makes.
pub const MAX_COPIES: f64 = 64.0;
/// Deeper than this is almost certainly a mistake.
pub const MAX_SUBFLOW_DEPTH: usize = 8;
/// Most nodes an expansion may make: each level multiplies.
pub const MAX_EXPANDED_NODES: i64 = 5000;
/// The port types a Subflow node gets its own value for (`PARAM_PORT_TYPES`).
const PARAM_PORT_TYPES: [&str; 3] = ["number", "string", "boolean"];

/// A Replicator's ports: port id → that port's Subflow Input in each copy.
type CopyPorts = Vec<(String, Vec<String>)>;

/// The flat graph, and what the engine shows on the visible instances.
#[derive(Debug, Default)]
pub struct Expanded {
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
    /// Every expanded node's id → the visible (top-level) instance it belongs to.
    pub owner: Vec<(String, String)>,
    /// Each visible instance's output ports: port id → the expanded Subflow Output node feeding it.
    pub instance_outputs: Vec<(String, Vec<(String, String)>)>,
    /// Every expanded node's id → the subflow and node it was copied from (`origin`): where a
    /// write to its data goes, so every copy of that node takes it.
    pub origin: Vec<(String, (String, String))>,
}

impl Expanded {
    /// Where expanded node `id` came from: its own entry, else `flow`'s node `id` itself.
    fn origin_of(&self, id: &str, flow: &str) -> (String, String) {
        self.origin.iter().find(|(k, _)| k == id).map_or_else(|| (flow.to_owned(), id.to_owned()), |(_, o)| o.clone())
    }
}

/// `copyCount`: `min(64, max(1, round(Number(count ?? 4))) || 1)`.
pub fn copy_count(node: &FlowNode) -> f64 {
    let raw = match node.controls.get("count") {
        Some(v) if !v.is_nullish() => to_number(v),
        _ => 4.0,
    };
    let n = js_max(1.0, js_round(raw));
    js_min(MAX_COPIES, if n.is_nan() || n == 0.0 { 1.0 } else { n })
}

/// Why an instance can't be expanded (`''` when it can).
fn expand_error(subflow_id: Option<&Value>, flow: Option<&Flow>, path: &[String]) -> String {
    let Some(Value::Str(id)) = subflow_id.filter(|v| matches!(v, Value::Str(s) if !s.is_empty())) else {
        return "Choose a subflow for this node (or make one: select nodes, then Ctrl+G)".into();
    };
    if flow.is_none() {
        return "Subflow not found: it was deleted, or the file that had it was not imported".into();
    }
    if path.contains(id) {
        return "A subflow can't contain itself".into();
    }
    if path.len() >= MAX_SUBFLOW_DEPTH {
        return format!("Subflows are nested more than {MAX_SUBFLOW_DEPTH} deep");
    }
    String::new()
}

/// `instanceValues`: the values set on an instance for its parameter ports, keyed by the Subflow
/// Input node that makes each port.
fn instance_values(n: &FlowNode, flow: &Flow) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = Vec::new();
    for p in &flow.inputs {
        // `new Map(list.map(p => [p.id, p.type]))`: the last record for the id gives the type.
        let ty = flow.inputs.iter().rev().find(|q| q.id == p.id).map_or("", |q| q.ty.as_str());
        if !PARAM_PORT_TYPES.contains(&ty) {
            continue;
        }
        match n.controls.get(&p.id) {
            None | Some(Value::Undefined | Value::Null) => {}
            Some(Value::Str(s)) if s.is_empty() => {}
            Some(v) => {
                out.retain(|(k, _)| *k != p.node_id);
                out.push((p.node_id.clone(), v.clone()));
            }
        }
    }
    out
}

/// A Subflow Input copy carries its instance's value for the port (`_instanceValue`).
fn with_instance_value(m: &FlowNode, own: &[(String, Value)]) -> Map {
    let mut controls = m.controls.clone();
    if m.ty == "subflow-input"
        && let Some((_, v)) = own.iter().find(|(k, _)| *k == m.id)
    {
        controls.insert("_instanceValue".into(), v.clone());
    }
    controls
}

fn qualified(prefix: &str, id: &str) -> String {
    format!("{prefix}/{id}")
}

/// `expandGraph` for one level: `subflow` finds a subflow by id (only subflows).
pub fn expand<'a>(
    nodes: &[FlowNode],
    edges: &[FlowEdge],
    subflow: &dyn Fn(&str) -> Option<&'a Flow>,
    path: &[String],
    budget: &mut i64,
) -> Expanded {
    let mut out = Expanded::default();
    if !nodes.iter().any(|n| n.ty == SUBFLOW_INSTANCE_TYPE || n.ty == REPLICATOR_TYPE) {
        *budget -= nodes.len() as i64;
        out.nodes = nodes.to_vec();
        out.edges = edges.to_vec();
        return out;
    }
    // Per instance: port id → the expanded Subflow Input / Output node.
    let mut in_ports: Vec<(String, Vec<(String, String)>)> = Vec::new();
    let mut out_ports: Vec<(String, Vec<(String, String)>)> = Vec::new();
    // Per Replicator: port id → the Subflow Input in each copy.
    let mut rep_in: Vec<(String, CopyPorts)> = Vec::new();

    for n in nodes {
        if n.ty == REPLICATOR_TYPE {
            expand_replicator(n, subflow, path, budget, &mut out, &mut rep_in);
            continue;
        }
        if n.ty != SUBFLOW_INSTANCE_TYPE {
            out.nodes.push(n.clone());
            *budget -= 1;
            continue;
        }
        let subflow_id = n.controls.get("subflowId");
        let flow = match subflow_id {
            Some(Value::Str(id)) => subflow(id),
            _ => None,
        };
        let error = if *budget <= 0 {
            format!("Too big to run: the subflows here would make more than {MAX_EXPANDED_NODES} nodes")
        } else {
            expand_error(subflow_id, flow, path)
        };
        let (true, Some(flow)) = (error.is_empty(), flow) else {
            // Stays as itself; its executor reports the error on the node.
            let mut kept = n.clone();
            kept.controls.insert("_expandError".into(), Value::Str(error));
            out.nodes.push(kept);
            continue;
        };
        let mut inner_path = path.to_vec();
        inner_path.push(flow.id.clone());
        let inner = expand(&flow.nodes, &flow.edges, subflow, &inner_path, budget);
        let own = instance_values(n, flow);
        let mut inner_ids = Vec::new();
        for m in &inner.nodes {
            let id = qualified(&n.id, &m.id);
            inner_ids.push(id.clone());
            out.nodes.push(FlowNode { id: id.clone(), controls: with_instance_value(m, &own), ..m.clone() });
            out.origin.push((id.clone(), inner.origin_of(&m.id, &flow.id)));
            out.owner.push((id, n.id.clone()));
        }
        for e in &inner.edges {
            out.edges.push(FlowEdge {
                id: qualified(&n.id, &e.id),
                source: qualified(&n.id, &e.source),
                target: qualified(&n.id, &e.target),
                ..e.clone()
            });
        }
        let ports = |list: &[crate::flow::Port]| -> Vec<(String, String)> {
            let mut m: Vec<(String, String)> = Vec::new();
            for p in list {
                let id = qualified(&n.id, &p.node_id);
                if inner_ids.contains(&id) {
                    // `new Map(...)`: a repeated port id keeps its first place and its last node.
                    match m.iter_mut().find(|(k, _)| *k == p.id) {
                        Some(slot) => slot.1 = id,
                        None => m.push((p.id.clone(), id)),
                    }
                }
            }
            m
        };
        in_ports.push((n.id.clone(), ports(&flow.inputs)));
        let outs = ports(&flow.outputs);
        out_ports.push((n.id.clone(), outs.clone()));
        out.instance_outputs.push((n.id.clone(), outs));
    }

    let find = |list: &[(String, Vec<(String, String)>)], id: &str| -> Option<Vec<(String, String)>> {
        list.iter().find(|(k, _)| k == id).map(|(_, v)| v.clone())
    };
    let get =
        |ports: &[(String, String)], handle: &str| ports.iter().find(|(k, _)| k == handle).map(|(_, v)| v.clone());
    for e in edges {
        let from_instance = find(&out_ports, &e.source);
        let to_instance = find(&in_ports, &e.target);
        let source = match &from_instance {
            Some(ports) => (!e.source_port.is_empty()).then(|| get(ports, &e.source_port)).flatten(),
            None => Some(e.source.clone()),
        };
        let source_port = if from_instance.is_some() { "value".to_owned() } else { e.source_port.clone() };
        if let Some((_, rep)) = rep_in.iter().find(|(k, _)| *k == e.target) {
            // Into a Replicator's port: the same wire into every copy's Subflow Input for it.
            let targets = (!e.target_port.is_empty()).then(|| rep.iter().find(|(k, _)| *k == e.target_port)).flatten();
            let (Some(source), Some((_, targets))) = (source, targets) else { continue };
            for (k, target) in targets.iter().enumerate() {
                out.edges.push(FlowEdge {
                    id: format!("{}#{k}", e.id),
                    source: source.clone(),
                    source_port: source_port.clone(),
                    target: target.clone(),
                    target_port: "value".into(),
                });
            }
            continue;
        }
        if from_instance.is_none() && to_instance.is_none() {
            out.edges.push(e.clone());
            continue;
        }
        let target = match &to_instance {
            Some(ports) => (!e.target_port.is_empty()).then(|| get(ports, &e.target_port)).flatten(),
            None => Some(e.target.clone()),
        };
        // A port the subflow no longer has.
        let (Some(source), Some(target)) = (source, target) else { continue };
        out.edges.push(FlowEdge {
            id: e.id.clone(),
            source,
            source_port,
            target,
            target_port: if to_instance.is_some() { "value".into() } else { e.target_port.clone() },
        });
    }
    out
}

fn expand_replicator<'a>(
    n: &FlowNode,
    subflow: &dyn Fn(&str) -> Option<&'a Flow>,
    path: &[String],
    budget: &mut i64,
    out: &mut Expanded,
    rep_in: &mut Vec<(String, CopyPorts)>,
) {
    let subflow_id = n.controls.get("subflowId");
    let flow = match subflow_id {
        Some(Value::Str(id)) => subflow(id),
        _ => None,
    };
    let count = copy_count(n);
    let mut error = expand_error(subflow_id, flow, path);
    if let Some(f) = flow
        && error.is_empty()
        && (*budget as f64) < count * js_max(1.0, f.nodes.len() as f64)
    {
        error = format!("Too big to run: {count} copies would make more than {MAX_EXPANDED_NODES} nodes");
    }
    // It stays either way: it gathers the copies' outputs, or reports the error. `_copies` is how
    // many copies this expansion made (an override of Copies doesn't re-expand).
    let mut kept = n.clone();
    if error.is_empty() {
        kept.controls.insert("_expandError".into(), Value::Undefined);
    } else {
        kept.controls.insert("_expandError".into(), Value::Str(error.clone()));
    }
    kept.controls.insert("_copies".into(), Value::Num(if error.is_empty() { count } else { 0.0 }));
    out.nodes.push(kept);
    *budget -= 1;
    let (true, Some(flow)) = (error.is_empty(), flow) else { return };
    let spread = n.controls.get("spread") != Some(&Value::Bool(false));
    let own = instance_values(n, flow);
    let mut ins: Vec<(String, Vec<String>)> = Vec::new();
    for k in 0..count as usize {
        let mut inner_path = path.to_vec();
        inner_path.push(flow.id.clone());
        let inner = expand(&flow.nodes, &flow.edges, subflow, &inner_path, budget);
        let prefix = format!("{}#{k}", n.id);
        let mut ids = Vec::new();
        for m in &inner.nodes {
            let id = qualified(&prefix, &m.id);
            ids.push(id.clone());
            let mut controls = with_instance_value(m, &own);
            if m.ty == COPY_INDEX_TYPE && controls.get("_copyIndex").is_none_or(|v| *v == Value::Undefined) {
                controls.insert("_copyIndex".into(), Value::Num(k as f64));
                controls.insert("_copyCount".into(), Value::Num(count));
            }
            if spread && m.ty == "subflow-input" && flow.inputs.iter().any(|p| p.node_id == m.id) {
                controls.insert("_spreadIndex".into(), Value::Num(k as f64));
            }
            out.nodes.push(FlowNode { id: id.clone(), controls, ..m.clone() });
            out.origin.push((id.clone(), inner.origin_of(&m.id, &flow.id)));
            out.owner.push((id, n.id.clone()));
        }
        for e in &inner.edges {
            out.edges.push(FlowEdge {
                id: qualified(&prefix, &e.id),
                source: qualified(&prefix, &e.source),
                target: qualified(&prefix, &e.target),
                ..e.clone()
            });
        }
        for p in &flow.inputs {
            let id = qualified(&prefix, &p.node_id);
            if !ids.contains(&id) {
                continue;
            }
            match ins.iter_mut().find(|(k, _)| *k == p.id) {
                Some((_, list)) => list.push(id),
                None => ins.push((p.id.clone(), vec![id])),
            }
        }
        // Each copy's Subflow Output feeds the Replicator's `port#k`: it makes the list.
        for p in &flow.outputs {
            let id = qualified(&prefix, &p.node_id);
            if !ids.contains(&id) {
                continue;
            }
            out.edges.push(FlowEdge {
                id: format!("{}#{k}:{}", n.id, p.id),
                source: id,
                source_port: "value".into(),
                target: n.id.clone(),
                target_port: format!("{}#{k}", p.id),
            });
        }
    }
    rep_in.push((n.id.clone(), ins));
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn node(controls: serde_json::Value) -> FlowNode {
        let doc = json!({"format": "latch-flow", "formatVersion": 2,
            "flow": {"id": "f", "name": "f", "nodes": [{"id": "r", "type": "replicator", "controls": controls}], "edges": []}});
        Flow::from_doc(&doc).unwrap().nodes.remove(0)
    }

    #[test]
    fn copy_count_defaults_rounds_and_clamps() {
        assert_eq!(copy_count(&node(json!({}))), 4.0);
        assert_eq!(copy_count(&node(json!({"count": null}))), 4.0, "null is unset: `count ?? 4`");
        assert_eq!(copy_count(&node(json!({"count": "abc"}))), 1.0, "NaN becomes 1: `|| 1`");
        assert_eq!(copy_count(&node(json!({"count": 0}))), 1.0);
        assert_eq!(copy_count(&node(json!({"count": 2.5}))), 3.0);
        assert_eq!(copy_count(&node(json!({"count": 1000}))), MAX_COPIES);
    }

    #[test]
    fn an_instance_gives_its_own_values_but_not_blank_text() {
        let sub = Flow::from_doc(&json!({"format": "latch-flow", "formatVersion": 2,
            "flow": {"id": "s", "name": "s", "kind": "subflow", "nodes": [], "edges": [],
                "ports": {"inputs": [
                    {"id": "t", "nodeId": "in_t", "type": "string"},
                    {"id": "b", "nodeId": "in_b", "type": "string"},
                    {"id": "n", "nodeId": "in_n", "type": "number"}]}}}))
        .unwrap();
        let mut inst = node(json!({"t": "hello", "b": "", "n": 0}));
        inst.ty = SUBFLOW_INSTANCE_TYPE.into();
        assert_eq!(
            instance_values(&inst, &sub),
            [("in_t".to_owned(), Value::from("hello")), ("in_n".to_owned(), Value::Num(0.0))]
        );
    }
}
