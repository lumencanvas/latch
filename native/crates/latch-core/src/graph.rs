//! What a flow is as the engine runs it, rebuilt on every edit: its nodes after subflow
//! expansion, the run order, the wires into each node, and the visible subflow instances. Mirrors
//! `engine/graphIndex.ts` (`buildGraphIndex`, `topologicalSort`, how inputs are read from wires)
//! and `engine/context.ts` `coerceToPortType`.
//!
//! Building one has no side effects: what each node carries from frame to frame ([`NodeState`])
//! starts empty, and the engine carries the old graph's over by id (`Engine::update_graph`).

use crate::flow::{Flow, LoadError};
use crate::registry::Executors;
use crate::{EdgeState, Node, Outputs};
use latch_defs::NodeDef;
use latch_value::number::{js_trim, number_to_string};
use latch_value::{Map, Value};
use std::collections::{HashMap, VecDeque};

/// What a node on a wiring loop reports (ExecutionEngine's `ON_A_LOOP`).
pub const ON_A_LOOP: &str = "Not running: it's on a wiring loop, or after one. Take out a wire of the loop, or carry the value with Send and Receive.";

/// One node as the graph has it, and what it carries from frame to frame.
pub(crate) struct Slot {
    pub id: String,
    pub ty: String,
    /// What the node is called on the canvas: a label given in the layout, else its name.
    pub label: String,
    pub def: Option<&'static NodeDef>,
    /// Definition defaults overlaid with the saved controls: what `ctx.controls` holds.
    pub controls: Map,
    /// The saved controls (`node.data`, less the type and label), as special outputs write them.
    pub saved: Map,
    /// For a node expanded from a subflow, that subflow's id and the node's id in it.
    pub origin: Option<(String, String)>,
    /// In the run order (false: on a wiring loop, or after one).
    pub runs: bool,
    pub state: NodeState,
}

/// What a node carries from frame to frame, and across an edit while its id stays.
#[derive(Default)]
pub(crate) struct NodeState {
    /// Its executor, holding its own state (`defineNodeState`); none for a type with no native
    /// executor.
    pub node: Option<Box<dyn Node>>,
    pub edges: EdgeState,
    /// Its last outputs. A node that throws keeps its previous ones.
    pub outputs: Option<Outputs>,
    /// Its error badge (the runtime store's `lastError`): what it threw, else the soft error it
    /// returned (`error`, then `_error`), else none; the loop message for a node on one.
    pub error: Option<String>,
}

pub(crate) struct Wire {
    pub source: usize,
    pub source_port: String,
    pub target_port: String,
    /// The target's definition of the port it goes into (its type, whether it collects), found
    /// once here rather than on every frame.
    pub port: Option<&'static latch_defs::Port>,
}

/// A visible subflow instance: it never runs; it shows what ran inside it.
pub(crate) struct Instance {
    pub id: String,
    /// Its output ports, and the Subflow Output node behind each.
    pub ports: Vec<(String, usize)>,
    /// The nodes that run inside it, in expansion order.
    pub members: Vec<usize>,
    /// Its outputs: the defined `value` of each port's Subflow Output.
    pub outputs: Option<Outputs>,
    /// The first error inside it, as `<node>: <error>`.
    pub error: Option<String>,
}

#[derive(Default)]
pub(crate) struct Graph {
    pub slots: Vec<Slot>,
    /// Node id → its slot.
    pub index: HashMap<String, usize>,
    /// Indices into `slots`, in run order. Nodes on a wiring loop, and after one, are left out.
    pub order: Vec<usize>,
    /// For each node, the wires into it, in the flow's edge order (the last wire wins).
    pub wires_into: Vec<Vec<Wire>>,
    /// For each node, its output ports with a wire (`wiredOutputs`, `ctx.connectedOutputs`).
    pub wired_out: Vec<Vec<String>>,
    /// Each visible subflow instance, folded at the end of every frame (`foldSubflowInstances`).
    pub instances: Vec<Instance>,
    /// Each visible Replicator that made copies (it runs as itself) and the nodes in its copies.
    pub replicators: Vec<(usize, Vec<usize>)>,
}

/// `coerceToPortType`: only primitive number/boolean/string ports, only on a type mismatch.
pub(crate) fn coerce_to_port_type(value: &Value, port_type: Option<&str>) -> Value {
    match (port_type, value) {
        (Some("number"), Value::Bool(b)) => Value::Num(f64::from(u8::from(*b))),
        (Some("boolean"), Value::Num(n)) => Value::Bool(*n != 0.0),
        (Some("string"), Value::Num(n)) => Value::Str(number_to_string(*n)),
        (Some("string"), Value::Bool(b)) => Value::Str(b.to_string()),
        _ => value.clone(),
    }
}

/// `isBlankNumber`: a number or slider control given blank text, which runs on what's below it.
pub(crate) fn is_blank_number(def: Option<&NodeDef>, key: &str, value: &Value) -> bool {
    matches!(value, Value::Str(s) if js_trim(s).is_empty())
        && def.and_then(|d| d.control(key)).is_some_and(|c| c.ty == "number" || c.ty == "slider")
}

/// The controls `executeNode` builds: every definition default, then the saved values, except
/// unset ones and blank numbers, which run on the default.
pub(crate) fn assemble_controls(def: Option<&NodeDef>, saved: &Map) -> Map {
    let mut controls = def.map(NodeDef::default_controls).unwrap_or_default();
    for (key, value) in saved {
        if *value != Value::Undefined && !is_blank_number(def, key, value) {
            controls.insert(key.clone(), value.clone());
        }
    }
    controls
}

/// `migrateNode`, as a load runs it: each node saved at an older data version than its
/// definition's, through its type's `migrate` in `make`, then at the current version. One whose
/// type has no migration here stays as it was ([`Graph::build`] refuses it if it runs).
pub(crate) fn migrated(flow: &Flow, make: &dyn Executors) -> Flow {
    let mut flow = flow.clone();
    for n in &mut flow.nodes {
        if let Some(d) = latch_defs::get(&n.ty)
            && n.version < d.data_version
            && let Some(migrate) = make.migrate(&n.ty)
        {
            n.controls = migrate(&n.controls, n.version);
            n.version = d.data_version;
        }
    }
    flow
}

impl Graph {
    /// The graph for `flow`, its Subflow and Replicator nodes running `subflows` (only those marked
    /// as subflows), each node with a fresh executor from `make`. The flows are as [`migrated`]
    /// gives them: a node at an older data version than its definition's fails the build, as does
    /// a node id taken twice once subflows expand.
    pub fn build(flow: &Flow, subflows: &[Flow], make: &dyn Executors) -> Result<Graph, LoadError> {
        let resolve = |id: &str| subflows.iter().find(|f| f.is_subflow && f.id == id);
        let mut budget = crate::expand::MAX_EXPANDED_NODES;
        let expanded = crate::expand::expand(&flow.nodes, &flow.edges, &resolve, &[], &mut budget);
        let origins: HashMap<&str, &(String, String)> = expanded.origin.iter().map(|(k, o)| (k.as_str(), o)).collect();
        let mut slots = Vec::with_capacity(expanded.nodes.len());
        let mut index: HashMap<String, usize> = HashMap::with_capacity(expanded.nodes.len());
        for (i, n) in expanded.nodes.iter().enumerate() {
            // A node whose own id is an expanded one (`i1/mul` beside instance `i1`): the browser's
            // id maps let the last win and send the instance's wires astray. Refused here, as a file
            // the editor can't make; everything after relies on one node per id.
            if index.insert(n.id.clone(), i).is_some() {
                return Err(LoadError::Malformed(format!("two nodes have the id {} once subflows are expanded", n.id)));
            }
            let def = latch_defs::get(&n.ty);
            let mut saved = n.controls.clone();
            if let Some(d) = def {
                // Older still after `migrated`: its type has no migration here.
                if n.version < d.data_version {
                    return Err(LoadError::NeedsMigration {
                        node: n.id.clone(),
                        ty: n.ty.clone(),
                        saved: n.version,
                        current: d.data_version,
                    });
                }
                // Data from a newer LATCH keeps its version for the next save (docToFlowState).
                if n.version > d.data_version {
                    saved.insert("_savedVersion".into(), Value::Num(f64::from(n.version)));
                }
            }
            // `docToFlowState`: `layout.label ?? def.name ?? 'Unknown: <type>'`
            let label =
                n.label.clone().or_else(|| def.map(|d| d.name.clone())).unwrap_or_else(|| format!("Unknown: {}", n.ty));
            slots.push(Slot {
                id: n.id.clone(),
                ty: n.ty.clone(),
                label,
                def,
                controls: assemble_controls(def, &saved),
                saved,
                origin: origins.get(n.id.as_str()).map(|o| (*o).clone()),
                runs: false,
                state: NodeState { node: make.create(&n.ty), edges: EdgeState::default(), outputs: None, error: None },
            });
        }

        let mut wires_into: Vec<Vec<Wire>> = (0..slots.len()).map(|_| Vec::new()).collect();
        // `wiredOutputs`: every edge with a source port, whatever it goes into.
        let mut wired_out: Vec<Vec<String>> = (0..slots.len()).map(|_| Vec::new()).collect();
        for e in &expanded.edges {
            if let Some(&s) = index.get(&e.source)
                && !e.source_port.is_empty()
                && !wired_out[s].contains(&e.source_port)
            {
                wired_out[s].push(e.source_port.clone());
            }
        }
        // Kahn's algorithm, as graphIndex.ts runs it: in-degrees, then a queue seeded in node order.
        let mut in_degree = vec![0usize; slots.len()];
        let mut adjacency: Vec<Vec<usize>> = (0..slots.len()).map(|_| Vec::new()).collect();
        for e in &expanded.edges {
            let (Some(&s), Some(&t)) = (index.get(&e.source), index.get(&e.target)) else { continue };
            let port = slots[t].def.and_then(|d| d.input(&e.target_port));
            wires_into[t].push(Wire {
                source: s,
                source_port: e.source_port.clone(),
                target_port: e.target_port.clone(),
                port,
            });
            // A wire into a feedback input is read from the previous frame: no ordering constraint.
            if !port.is_some_and(|p| p.feedback) {
                adjacency[s].push(t);
                in_degree[t] += 1;
            }
        }
        let mut queue: VecDeque<usize> = (0..slots.len()).filter(|&i| in_degree[i] == 0).collect();
        let mut order = Vec::with_capacity(slots.len());
        while let Some(i) = queue.pop_front() {
            order.push(i);
            for &n in &adjacency[i] {
                in_degree[n] -= 1;
                if in_degree[n] == 0 {
                    queue.push_back(n);
                }
            }
        }
        order.iter().for_each(|&i| slots[i].runs = true);
        // A node on a wiring loop, or after one, never runs: that is its badge.
        for s in slots.iter_mut().filter(|s| !s.runs) {
            s.state.error = Some(ON_A_LOOP.into());
        }

        // `instanceMembers`: the expanded nodes of each visible instance or Replicator, by owner
        // in first-seen order.
        let mut members: Vec<(&str, Vec<usize>)> = Vec::new();
        for (id, owner) in &expanded.owner {
            let Some(&n) = index.get(id) else { continue };
            match members.iter_mut().find(|(o, _)| o == owner) {
                Some((_, list)) => list.push(n),
                None => members.push((owner.as_str(), vec![n])),
            }
        }
        let members_of =
            |owner: &str| members.iter().find(|(o, _)| *o == owner).map(|(_, m)| m.clone()).unwrap_or_default();
        let instances = expanded
            .instance_outputs
            .iter()
            .map(|(id, ports)| Instance {
                id: id.clone(),
                ports: ports.iter().filter_map(|(p, n)| Some((p.clone(), *index.get(n)?))).collect(),
                members: members_of(id),
                outputs: None,
                error: None,
            })
            .collect();
        let replicators = members
            .iter()
            .filter(|(owner, _)| !expanded.instance_outputs.iter().any(|(i, _)| i == owner))
            .filter_map(|(owner, list)| Some((*index.get(*owner)?, list.clone())))
            .collect();
        Ok(Graph { slots, index, order, wires_into, wired_out, instances, replicators })
    }

    pub fn slot(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn instance(&self, id: &str) -> Option<&Instance> {
        self.instances.iter().find(|s| s.id == id)
    }

    /// `readNodeInputs`: each wire's source output, coerced to the input's type; a `multiple`
    /// input collects every wire, flattening arrays.
    pub fn read_inputs(&self, i: usize) -> Map {
        let mut inputs = Map::new();
        for w in &self.wires_into[i] {
            if w.source_port.is_empty() || w.target_port.is_empty() {
                continue;
            }
            let Some(v) = self.slots[w.source].state.outputs.as_ref().and_then(|o| o.get(&w.source_port)) else {
                continue;
            };
            if *v == Value::Undefined {
                continue;
            }
            let port = w.port;
            let coerced = coerce_to_port_type(v, port.map(|p| p.ty.as_str()));
            if port.is_some_and(|p| p.multiple) {
                let items = match coerced {
                    Value::Array(a) => a,
                    other => vec![other].into(),
                };
                match inputs.get_mut(&w.target_port) {
                    Some(Value::Array(prev)) => std::sync::Arc::make_mut(prev).extend(items.iter().cloned()),
                    _ => {
                        inputs.insert(w.target_port.clone(), Value::Array(items));
                    }
                }
            } else {
                inputs.insert(w.target_port.clone(), coerced);
            }
        }
        inputs
    }

    /// `firstInnerError`: the first of `members` with an error, as `<node>: <error>`.
    pub fn first_inner_error(&self, members: &[usize]) -> Option<String> {
        members.iter().find_map(|&n| {
            let s = &self.slots[n];
            let err = s.state.error.as_deref().filter(|e| !e.is_empty())?;
            Some(format!("{}: {err}", if s.label.is_empty() { &s.ty } else { &s.label }))
        })
    }
}
