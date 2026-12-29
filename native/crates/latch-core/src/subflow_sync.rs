//! The editor keeping subflows and the nodes that run them in step (`stores/flows/subflowOps.ts`:
//! `syncSubflowPorts`, `syncSubflowInstances`). The app runs it on every load, and again whenever
//! a subflow's ports or a Subflow or Replicator node's choice of subflow change (App.vue watches
//! `subflowPortsSignature`, [`signature`] here). So the store's flows are what a file becomes
//! once loaded:
//! - a subflow's port records are rebuilt from its Subflow Input and Output nodes (records from a
//!   file are never trusted), each port node getting its `portId`;
//! - each Subflow and Replicator node takes its subflow's ports (`_dynamicInputs`,
//!   `_dynamicOutputs`, `_dynamicControls`): a Replicator's outputs and what a scene may set on
//!   the node come from them;
//! - a wire to a port its node no longer has is removed, and kept ([`Stash`]) to come back when
//!   the port does.
//!
//! What differs: a port node with no port id, and no record naming it, gets a random one in the
//! app (`nanoid()`); here, one made from its node's id.

use crate::expand::{REPLICATOR_TYPE, SUBFLOW_INSTANCE_TYPE};
use crate::flow::{Flow, FlowEdge, FlowNode, Port};
use crate::subflow_default::{PARAM_PORT_TYPES, subflow_default};
use latch_value::number::to_js_string;
use latch_value::{Map, Value, json, object};
use std::collections::HashSet;

const INPUT: &str = "subflow-input";
const OUTPUT: &str = "subflow-output";
const PARAM_DESCRIPTION: &str =
    "This Subflow node's own value when the port isn't wired; left empty, the subflow's Default";

fn hosts_subflow(ty: &str) -> bool {
    ty == SUBFLOW_INSTANCE_TYPE || ty == REPLICATOR_TYPE
}

/// `String(v ?? '')`.
fn text(v: &Value) -> String {
    if v.is_nullish() { String::new() } else { to_js_string(v) }
}

/// A wire removed with its port (`PrunedWire`). `waiting`: its port was missing at the last sync,
/// so the port coming back brings it back. `alongside`: the other wires into its input when it
/// went; a single-wire input wired anew since is left as it is.
#[derive(Debug, Clone)]
struct Pruned {
    edge: FlowEdge,
    waiting: bool,
    alongside: Vec<String>,
}

/// `prunedSubflowWires`: removed wires by flow id. The app keeps it for the page's life; here it
/// lasts as long as the store.
#[derive(Debug, Clone, Default)]
pub(crate) struct Stash(Vec<(String, Vec<Pruned>)>);

impl Stash {
    fn get(&self, flow: &str) -> &[Pruned] {
        self.0.iter().find(|(f, _)| f == flow).map_or(&[], |(_, l)| l.as_slice())
    }

    /// `set`, or `delete` when empty; a flow already here keeps its place.
    fn set(&mut self, flow: &str, list: Vec<Pruned>) {
        let at = self.0.iter().position(|(f, _)| f == flow);
        match (at, list.is_empty()) {
            (Some(i), true) => {
                self.0.remove(i);
            }
            (Some(i), false) => self.0[i].1 = list,
            (None, false) => self.0.push((flow.to_owned(), list)),
            (None, true) => {}
        }
    }
}

/// `subflowPortsSignature`: what the sync depends on. When an edit changes it, the app syncs.
pub(crate) fn signature<'a>(flows: impl IntoIterator<Item = &'a Flow>) -> String {
    let mut parts: Vec<String> = Vec::new();
    for f in flows {
        if f.is_subflow {
            let ports = |list: &[Port]| {
                list.iter().map(|p| format!("{:?}", (&p.id, &p.name, &p.ty, &p.node_id))).collect::<Vec<_>>().join(",")
            };
            parts.push(format!("{}=[{}][{}]", f.id, ports(&f.inputs), ports(&f.outputs)));
            for n in f.nodes.iter().filter(|n| n.ty == INPUT || n.ty == OUTPUT) {
                let field = |k: &str| text(n.control(k));
                parts.push(format!(
                    "{}:{}:{}:{}:{}:{}:{}",
                    f.id,
                    n.id,
                    n.ty,
                    field("portId"),
                    field("portName"),
                    field("portType"),
                    field("defaultValue")
                ));
            }
        }
        for n in f.nodes.iter().filter(|n| hosts_subflow(&n.ty)) {
            parts.push(format!("{}/{}>{}", f.id, n.id, text(n.control("subflowId"))));
        }
    }
    parts.join("|")
}

/// `syncSubflowInstances` over the store's flows (the running flow and its subflows). Returns how
/// many wires went.
pub(crate) fn sync(flows: &mut [&mut Flow], stash: &mut Stash) -> usize {
    for f in flows.iter_mut().filter(|f| f.is_subflow) {
        sync_ports(f);
    }
    // What each subflow gives the nodes that run it: the first subflow of each id.
    let mut given: Vec<(String, Given)> = Vec::new();
    for f in flows.iter().filter(|f| f.is_subflow) {
        if !given.iter().any(|(id, _)| *id == f.id) {
            given.push((f.id.clone(), Given::of(f)));
        }
    }
    let mut pruned = 0;
    for flow in flows.iter_mut() {
        pruned += sync_hosts(flow, &given, stash);
    }
    for flow in flows.iter_mut() {
        restore(flow, stash);
    }
    pruned
}

/// `syncSubflowPorts`: one port per Subflow Input or Output node, named and typed by the node, in
/// the order the records had them (new ones by height on the canvas).
fn sync_ports(flow: &mut Flow) {
    let inputs = std::mem::take(&mut flow.inputs);
    flow.inputs = rebuild(&mut flow.nodes, &inputs, INPUT);
    let outputs = std::mem::take(&mut flow.outputs);
    flow.outputs = rebuild(&mut flow.nodes, &outputs, OUTPUT);
}

fn rebuild(nodes: &mut [FlowNode], old: &[Port], ty: &str) -> Vec<Port> {
    let fallback = if ty == INPUT { "input" } else { "output" };
    let mut order: Vec<usize> = (0..nodes.len()).filter(|&i| nodes[i].ty == ty).collect();
    // `sort((a, b) => a.position.y - b.position.y)`, as V8 sorts: -0 and 0 are the same height.
    latch_value::sort::sort_by(&mut order, |&a, &b| nodes[a].y - nodes[b].y);
    let mut seen: HashSet<String> = HashSet::new();
    for &i in &order {
        let own = match nodes[i].control("portId") {
            Value::Str(s) if !s.is_empty() && !seen.contains(s) => Some(s.clone()),
            _ => None,
        };
        let id = own.unwrap_or_else(|| {
            let n = &nodes[i];
            let id = old
                .iter()
                .find(|p| p.node_id == n.id && !seen.contains(&p.id))
                .map(|p| p.id.clone())
                .unwrap_or_else(|| fresh_id(&n.id, &seen));
            object::set(&mut nodes[i].controls, "portId".into(), Value::Str(id.clone()));
            id
        });
        seen.insert(id);
    }
    let port_of = |n: &FlowNode| {
        // The node's label: its own, else its definition's name, as a load gives it.
        let label = n
            .label
            .clone()
            .unwrap_or_else(|| latch_defs::get(&n.ty).map_or_else(|| format!("Unknown: {}", n.ty), |d| d.name.clone()));
        let name = n.control("portName");
        let port_type = n.control("portType");
        Port {
            id: text(n.control("portId")),
            name: if name.truthy() {
                to_js_string(name)
            } else if !label.is_empty() {
                label
            } else {
                fallback.to_owned()
            },
            ty: if port_type.truthy() { to_js_string(port_type) } else { "any".to_owned() },
            node_id: n.id.clone(),
        }
    };
    let mut by_port: Vec<(String, usize)> = order.iter().map(|&i| (text(nodes[i].control("portId")), i)).collect();
    let mut next = Vec::new();
    for p in old {
        if let Some(at) = by_port.iter().position(|(id, _)| *id == p.id) {
            let (_, i) = by_port.remove(at);
            next.push(port_of(&nodes[i]));
        }
    }
    next.extend(by_port.into_iter().map(|(_, i)| port_of(&nodes[i])));
    next
}

/// An id for a port node with none (the app's is random): from the node's id, unique in the list.
fn fresh_id(node: &str, seen: &HashSet<String>) -> String {
    let mut id = format!("{node}-port");
    while seen.contains(&id) {
        id.push('_');
    }
    id
}

/// What a subflow gives a node that runs it.
struct Given {
    inputs: Value,
    outputs: Value,
    /// A Replicator's outputs are lists (one item a copy): typed any, so they reach list inputs.
    replicator_outputs: Value,
    controls: Value,
    input_ids: HashSet<String>,
    output_ids: HashSet<String>,
}

impl Given {
    fn of(sub: &Flow) -> Given {
        let port = |id: &str, ty: &str, label: String| {
            let mut m = Map::new();
            m.insert("id".into(), Value::from(id));
            m.insert("type".into(), Value::from(if ty.is_empty() { "any" } else { ty }));
            m.insert("label".into(), Value::Str(label));
            Value::object(m)
        };
        let ports = |list: &[Port]| Value::array(list.iter().map(|p| port(&p.id, &p.ty, p.name.clone())).collect());
        Given {
            inputs: ports(&sub.inputs),
            outputs: ports(&sub.outputs),
            replicator_outputs: Value::array(
                sub.outputs.iter().map(|p| port(&p.id, "any", format!("{} (list)", p.name))).collect(),
            ),
            controls: param_controls(sub),
            input_ids: sub.inputs.iter().map(|p| p.id.clone()).collect(),
            output_ids: sub.outputs.iter().map(|p| p.id.clone()).collect(),
        }
    }
}

/// `subflowParamControls` (services/flowDoc.ts): a control on the node for each port of a
/// parameter type, defaulting to the subflow's Default.
fn param_controls(sub: &Flow) -> Value {
    let mut out = Vec::new();
    for p in &sub.inputs {
        let port_node = sub.nodes.iter().find(|n| matches!(n.control("portId"), Value::Str(s) if *s == p.id));
        let default = subflow_default(port_node.map_or(&Value::Undefined, |n| n.control("defaultValue")), &p.ty);
        if !PARAM_PORT_TYPES.contains(&p.ty.as_str()) {
            continue;
        }
        let mut c = Map::new();
        c.insert("id".into(), Value::from(p.id.as_str()));
        let (ty, default) = match p.ty.as_str() {
            "number" => ("number", if matches!(default, Value::Num(_)) { default } else { Value::Undefined }),
            "boolean" => ("toggle", Value::Bool(default == Value::Bool(true))),
            _ => ("text", if matches!(default, Value::Str(_)) { default } else { Value::from("") }),
        };
        c.insert("type".into(), Value::from(ty));
        c.insert("label".into(), Value::from(p.name.as_str()));
        let numeric = matches!(default, Value::Num(_));
        c.insert("default".into(), default);
        c.insert("description".into(), Value::from(PARAM_DESCRIPTION));
        if ty == "number" && !numeric {
            // No Default: the control starts empty (the inner node keeps its own setting).
            let mut props = Map::new();
            props.insert("placeholder".into(), Value::from("inner node's own"));
            c.insert("props".into(), Value::object(props));
        }
        out.push(Value::object(c));
    }
    Value::array(out)
}

/// `JSON.stringify(a ?? []) !== JSON.stringify(b)`.
fn differs(a: &Value, b: &Value) -> bool {
    let a = if a.is_nullish() { Value::array(Vec::new()) } else { a.clone() };
    json::stringify(&a) != json::stringify(b)
}

/// Give each Subflow and Replicator node of `flow` its subflow's ports, and drop wires to ports it
/// doesn't have. A node whose subflow is missing is left as it is, its wires too, so a subflow
/// that comes back later finds them.
fn sync_hosts(flow: &mut Flow, given: &[(String, Given)], stash: &mut Stash) -> usize {
    let mut pruned = 0;
    for i in 0..flow.nodes.len() {
        let n = &flow.nodes[i];
        if !hosts_subflow(&n.ty) {
            continue;
        }
        let Value::Str(sub) = n.control("subflowId") else { continue };
        let Some((_, g)) = given.iter().find(|(id, _)| id == sub) else { continue };
        let outputs = if n.ty == REPLICATOR_TYPE { &g.replicator_outputs } else { &g.outputs };
        if differs(n.control("_dynamicInputs"), &g.inputs)
            || differs(n.control("_dynamicOutputs"), outputs)
            || differs(n.control("_dynamicControls"), &g.controls)
        {
            let controls = &mut flow.nodes[i].controls;
            object::set(controls, "_dynamicInputs".into(), g.inputs.clone());
            object::set(controls, "_dynamicOutputs".into(), outputs.clone());
            object::set(controls, "_dynamicControls".into(), g.controls.clone());
        }
        let id = flow.nodes[i].id.clone();
        // A wire into or out of the node stays only on a port it has.
        let (kept, gone): (Vec<FlowEdge>, Vec<FlowEdge>) = std::mem::take(&mut flow.edges).into_iter().partition(|e| {
            (e.target != id || g.input_ids.contains(&e.target_port))
                && (e.source != id || g.output_ids.contains(&e.source_port))
        });
        if !gone.is_empty() {
            pruned += gone.len();
            let gone_ids: HashSet<&str> = gone.iter().map(|e| e.id.as_str()).collect();
            let mut list: Vec<Pruned> =
                stash.get(&flow.id).iter().filter(|w| !gone_ids.contains(w.edge.id.as_str())).cloned().collect();
            for edge in &gone {
                let alongside = kept
                    .iter()
                    .filter(|x| x.target == edge.target && x.target_port == edge.target_port)
                    .map(|x| x.id.clone())
                    .collect();
                list.push(Pruned { edge: edge.clone(), waiting: true, alongside });
            }
            stash.set(&flow.id, list);
        }
        flow.edges = kept;
    }
    pruned
}

/// A port that came back brings back the wires removed with it, once both ends of the wire and
/// both its ports are there. A wire is only brought back at the sync that sees its port return
/// (`waiting`): one that is out while its port is there was deleted on purpose and is forgotten.
/// A wire whose node is gone keeps waiting (undoing that delete brings the node back).
fn restore(flow: &mut Flow, stash: &mut Stash) {
    let list = stash.get(&flow.id).to_vec();
    if list.is_empty() {
        return;
    }
    let node = |id: &str| flow.nodes.iter().find(|n| n.id == id);
    let has_port = |id: &str, handle: &str, key: &str| match node(id) {
        None => false,
        Some(n) if !hosts_subflow(&n.ty) => true,
        Some(n) => match n.control(key) {
            Value::Array(ports) => ports.iter().any(|p| *object::get(p, "id") == Value::from(handle)),
            _ => false,
        },
    };
    let takes_many = |id: &str, handle: &str| match node(id) {
        Some(n) if !hosts_subflow(&n.ty) => {
            latch_defs::get(&n.ty).and_then(|d| d.inputs.iter().find(|p| p.id == handle)).is_some_and(|p| p.multiple)
        }
        _ => false,
    };
    let same = |x: &FlowEdge, e: &FlowEdge| {
        x.id == e.id
            || (x.source == e.source
                && x.source_port == e.source_port
                && x.target == e.target
                && x.target_port == e.target_port)
    };
    let mut kept: Vec<Pruned> = Vec::new();
    let mut back: Vec<FlowEdge> = Vec::new();
    for w in list {
        let e = &w.edge;
        if flow.edges.iter().any(|x| same(x, e)) || back.iter().any(|x| same(x, e)) {
            // In place: it may wait again if its port goes again.
            kept.push(Pruned { waiting: false, ..w });
            continue;
        }
        if node(&e.source).is_none() || node(&e.target).is_none() {
            kept.push(w);
            continue;
        }
        if !has_port(&e.source, &e.source_port, "_dynamicOutputs")
            || !has_port(&e.target, &e.target_port, "_dynamicInputs")
        {
            kept.push(Pruned { waiting: true, ..w });
            continue;
        }
        if !w.waiting {
            continue; // deleted while its port was there: forgotten
        }
        let taken = flow
            .edges
            .iter()
            .any(|x| x.target == e.target && x.target_port == e.target_port && !w.alongside.contains(&x.id));
        if taken && !takes_many(&e.target, &e.target_port) {
            continue;
        }
        back.push(e.clone());
        kept.push(Pruned { waiting: false, ..w });
    }
    stash.set(&flow.id, kept);
    flow.edges.extend(back);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn native_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
    }

    fn record(p: &Port) -> Value {
        let mut m = Map::new();
        m.insert("id".into(), Value::from(p.id.as_str()));
        m.insert("name".into(), Value::from(p.name.as_str()));
        m.insert("type".into(), Value::from(p.ty.as_str()));
        m.insert("nodeId".into(), Value::from(p.node_id.as_str()));
        Value::object(m)
    }

    /// `v ?? null`.
    fn or_null(v: &Value) -> Value {
        if v.is_nullish() { Value::Null } else { v.clone() }
    }

    /// What the table records of a flow after the sync.
    fn left(f: &Flow) -> Value {
        let mut m = Map::new();
        m.insert("id".into(), Value::from(f.id.as_str()));
        if f.is_subflow {
            m.insert("inputs".into(), Value::array(f.inputs.iter().map(record).collect()));
            m.insert("outputs".into(), Value::array(f.outputs.iter().map(record).collect()));
        }
        let mut port_ids = Map::new();
        for n in f.nodes.iter().filter(|n| n.ty == INPUT || n.ty == OUTPUT) {
            object::set(&mut port_ids, n.id.clone(), or_null(n.control("portId")));
        }
        m.insert("portIds".into(), Value::object(port_ids));
        let mut hosts = Map::new();
        for n in f.nodes.iter().filter(|n| hosts_subflow(&n.ty)) {
            let mut d = Map::new();
            for k in ["_dynamicInputs", "_dynamicOutputs", "_dynamicControls"] {
                d.insert(k.into(), or_null(n.control(k)));
            }
            object::set(&mut hosts, n.id.clone(), Value::object(d));
        }
        m.insert("hosts".into(), Value::object(hosts));
        m.insert("edges".into(), Value::array(f.edges.iter().map(|e| Value::from(e.id.as_str())).collect()));
        Value::object(m)
    }

    /// Each recorded flow file with subflows, loaded and synced, against what the app's load leaves
    /// (`native/defs/subflow-sync.json`, which tests/unit/docs/nativeDefs.test.ts writes).
    #[test]
    fn a_load_leaves_what_the_apps_does() {
        let table = std::fs::read_to_string(native_dir().join("defs/subflow-sync.json")).unwrap();
        let Value::Array(lines) = json::parse(&table).unwrap() else { panic!("not a list") };
        assert!(lines.len() >= 10, "{} files", lines.len());
        for line in lines.iter() {
            let file = text(&object::get(line, "file"));
            let doc =
                Flow::parse_text(&std::fs::read_to_string(native_dir().join("flows").join(&file)).unwrap()).unwrap();
            // The port ids the file has; one the load makes is random in the app, `(new)` in the table.
            let mut known: HashSet<&str> = HashSet::new();
            for d in doc["exportedFlows"].as_array().into_iter().flatten() {
                let f = &d["flow"];
                for n in f["nodes"].as_array().into_iter().flatten() {
                    known.extend(n["controls"]["portId"].as_str());
                }
                for list in [&f["ports"]["inputs"], &f["ports"]["outputs"]] {
                    known.extend(list.as_array().into_iter().flatten().filter_map(|r| r["id"].as_str()));
                }
            }
            let (mut main, mut subflows) = Flow::from_file(&doc).unwrap();
            let mut flows: Vec<&mut Flow> = std::iter::once(&mut main).chain(&mut subflows).collect();
            let pruned = sync(&mut flows, &mut Stash::default());
            assert_eq!(Value::Num(pruned as f64), *object::get(line, "pruned"), "{file}: wires removed");
            let mut ours = json::stringify(&Value::array(flows.iter().map(|f| left(f)).collect())).unwrap();
            for p in flows.iter().flat_map(|f| f.inputs.iter().chain(&f.outputs)) {
                if !known.contains(p.id.as_str()) {
                    ours = ours.replace(&json::stringify(&Value::from(p.id.as_str())).unwrap(), "\"(new)\"");
                }
            }
            assert_eq!(Some(ours), json::stringify(&object::get(line, "flows")), "{file}");
        }
    }

    /// New ports go by height as V8 sorts them: -0 is 0, so those two keep the file's order.
    #[test]
    fn new_ports_at_zero_and_minus_zero_keep_the_files_order() {
        let node = |id: &str, y: f64| FlowNode {
            id: id.into(),
            ty: INPUT.into(),
            version: 1,
            controls: Map::new(),
            label: None,
            y,
        };
        let mut nodes = vec![node("a", 0.0), node("b", -0.0), node("c", -5.0)];
        let ports = rebuild(&mut nodes, &[], INPUT);
        let order: Vec<&str> = ports.iter().map(|p| p.node_id.as_str()).collect();
        assert_eq!(order, ["c", "a", "b"]);
    }

    /// The sync depends on what the signature holds: a node's subflow, a port node's fields.
    #[test]
    fn the_signature_moves_with_what_the_sync_reads() {
        let doc =
            Flow::parse_text(&std::fs::read_to_string(native_dir().join("flows/subflow-sync.latch")).unwrap()).unwrap();
        let (mut main, mut subflows) = Flow::from_file(&doc).unwrap();
        let before = signature(std::iter::once(&main).chain(&subflows));
        main.nodes.iter_mut().find(|n| n.id == "c1").unwrap().controls.insert("value".into(), Value::Num(9.0));
        assert_eq!(signature(std::iter::once(&main).chain(&subflows)), before, "a plain node's data");
        object::set(
            &mut main.nodes.iter_mut().find(|n| n.id == "inst").unwrap().controls,
            "subflowId".into(),
            Value::from("t"),
        );
        let switched = signature(std::iter::once(&main).chain(&subflows));
        assert_ne!(switched, before, "a node's subflow");
        object::set(&mut subflows[0].nodes[0].controls, "defaultValue".into(), Value::Num(3.0));
        assert_ne!(signature(std::iter::once(&main).chain(&subflows)), switched, "a port node's Default");
    }
}
