//! The flow as the editor's store holds it while it runs (stores/flows.ts): the running flow and the
//! subflows it can run, as a load leaves them (migrated, and subflows and the nodes that run them
//! in step: [`crate::subflow_sync`]), with every write to node data in them (`applyNodeData`).
//! The engine builds its graph from it, rebuilds from it after a write that changes what a
//! Subflow or Replicator node expands to (as the editor's watcher does), and gives nodes its
//! scenes and its nodes' data through a [`SceneView`].

use crate::expand::{REPLICATOR_TYPE, SUBFLOW_INSTANCE_TYPE};
use crate::flow::Flow;
use crate::registry::Executors;
use crate::scenes::SceneView;
use crate::subflow_sync::{self, Stash};
use crate::trust::{CODE_DISABLED_KEY, code_key_of};
use latch_value::object::set;
use latch_value::{Map, Value};

#[derive(Clone)]
pub(crate) struct Store {
    pub flow: Flow,
    pub subflows: Vec<Flow>,
    /// Wires the sync removed with their ports, to bring back with them.
    stash: Stash,
}

/// A write as the store took it.
pub(crate) struct Written {
    /// The data written, less what the rules refused.
    pub data: Map,
    /// The write edits a code node's source, which clears its disabled flag.
    pub clears_disabled: bool,
    /// The node is a Subflow or Replicator node: what it expands to may have changed.
    pub hosts: bool,
}

impl Store {
    /// Whether flow `flow` (the one running or a subflow) holds node `node` (`resourceAlive`).
    pub fn holds(&self, flow: &str, node: &str) -> bool {
        std::iter::once(&self.flow).chain(&self.subflows).any(|f| f.id == flow && f.nodes.iter().any(|n| n.id == node))
    }

    /// The flows as a load leaves them: migrated ([`crate::graph::migrated`]) and synced.
    pub fn new(flow: &Flow, subflows: &[Flow], make: &dyn Executors) -> Store {
        Store::loaded(flow, subflows, make, Stash::default())
    }

    /// Every flow replaced, as a load replaces them. The wires the sync removed before stay
    /// removed, to come back with their ports.
    pub fn replaced(&self, flow: &Flow, subflows: &[Flow], make: &dyn Executors) -> Store {
        Store::loaded(flow, subflows, make, self.stash.clone())
    }

    fn loaded(flow: &Flow, subflows: &[Flow], make: &dyn Executors, stash: Stash) -> Store {
        let mut store = Store {
            flow: crate::graph::migrated(flow, make),
            subflows: subflows.iter().map(|f| crate::graph::migrated(f, make)).collect(),
            stash,
        };
        store.sync();
        store
    }

    /// Every flow replaced by the editor's store as it holds them now, taken as they are: a host
    /// that is the editor (the browser app) migrated and synced them itself, the sync running
    /// only when what it depends on changed, so running it again here could change them.
    pub fn given(&self, flow: &Flow, subflows: &[Flow], make: &dyn Executors) -> Store {
        Store {
            flow: crate::graph::migrated(flow, make),
            subflows: subflows.iter().map(|f| crate::graph::migrated(f, make)).collect(),
            stash: self.stash.clone(),
        }
    }

    /// The running flow edited, the subflows kept as they are: the sync runs when the edit
    /// changes what it depends on (a Subflow or Replicator node added, or given another
    /// subflow), as App.vue's watcher runs it.
    pub fn edited(&self, flow: &Flow, make: &dyn Executors) -> Store {
        let mut store = Store {
            flow: crate::graph::migrated(flow, make),
            subflows: self.subflows.clone(),
            stash: self.stash.clone(),
        };
        if store.signature() != self.signature() {
            store.sync();
        }
        store
    }

    fn signature(&self) -> String {
        subflow_sync::signature(std::iter::once(&self.flow).chain(&self.subflows))
    }

    fn sync(&mut self) {
        let mut flows: Vec<&mut Flow> = std::iter::once(&mut self.flow).chain(&mut self.subflows).collect();
        subflow_sync::sync(&mut flows, &mut self.stash);
    }

    /// The running flow's scenes, over its nodes as they are now.
    pub fn scenes(&self) -> SceneView<'_> {
        SceneView::new(&self.flow.scenes, &self.flow.nodes)
    }

    /// `updateNodeData(node, data)` (`flow` None: the running flow's node) or
    /// `updateNodeDataInFlow(flow, node, data)`, by `applyNodeData`'s rules. `None` for a node the
    /// flow doesn't have, which takes nothing.
    pub fn write(&mut self, flow: Option<&str>, node: &str, data: Map) -> Option<Written> {
        let n = match flow {
            None => self.flow.nodes.iter_mut().find(|n| n.id == node),
            Some(f) => self.subflows.iter_mut().find(|s| s.id == f)?.nodes.iter_mut().find(|n| n.id == node),
        }?;
        let data = allowed(&n.ty, data);
        let clears_disabled = edits_code(&n.ty, &n.controls, &data);
        if let Some(label) = patch(&mut n.controls, &data, clears_disabled) {
            n.label = Some(label);
        }
        Some(Written { data, clears_disabled, hosts: n.ty == SUBFLOW_INSTANCE_TYPE || n.ty == REPLICATOR_TYPE })
    }
}

/// `applyNodeData`: a write may disable code but not enable it, and never changes the node's type.
fn allowed(ty: &str, mut data: Map) -> Map {
    if data.get(CODE_DISABLED_KEY).is_some_and(|v| *v != Value::Bool(true)) {
        data.shift_remove(CODE_DISABLED_KEY);
    }
    if data.get("nodeType").is_some_and(|v| *v != Value::Str(ty.to_owned())) {
        data.shift_remove("nodeType");
    }
    data
}

/// Editing a code node's source (its code key written with a new value, the disabled flag not
/// written) clears its disabled flag.
fn edits_code(ty: &str, saved: &Map, data: &Map) -> bool {
    code_key_of(ty).is_some_and(|k| {
        saved.contains_key(CODE_DISABLED_KEY)
            && !data.contains_key(CODE_DISABLED_KEY)
            && data.get(k).is_some_and(|v| saved.get(k) != Some(v))
    })
}

/// A write into a node's saved data (`{ ...node.data, ...data }`). The type and the embedded
/// definition aren't controls (`executeNode` leaves them out); the label, which names the node's
/// errors, is returned (a label that isn't a string names it with nothing).
pub(crate) fn patch(saved: &mut Map, data: &Map, clears_disabled: bool) -> Option<String> {
    let mut label = None;
    for (k, v) in data {
        match k.as_str() {
            "nodeType" | "definition" => {}
            "label" => label = Some(if let Value::Str(l) = v { l.clone() } else { String::new() }),
            _ => set(saved, k.clone(), v.clone()),
        }
    }
    if clears_disabled {
        saved.shift_remove(CODE_DISABLED_KEY);
    }
    label
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Node;

    fn none(_: &str) -> Option<Box<dyn Node>> {
        None
    }

    fn edges(f: &Flow) -> Vec<&str> {
        f.edges.iter().map(|e| e.id.as_str()).collect()
    }

    /// A Subflow node switched to another subflow loses the wires to ports that one lacks; switched
    /// back, by an edit or by every flow replaced, it gets them back: `e14` too, though `e13` holds
    /// its single input, since `e13` was there when it went. An edit that changes no node's
    /// subflow leaves the nodes as it gives them.
    #[test]
    fn wires_go_and_come_back_with_their_ports() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../flows/subflow-sync.latch");
        let doc = Flow::parse_text(&std::fs::read_to_string(path).unwrap()).unwrap();
        let (main, subflows) = Flow::from_file(&doc).unwrap();
        let store = Store::new(&main, &subflows, &none);
        assert_eq!(edges(&store.flow), ["e1", "e3", "e6", "e7", "e13", "e14"]);
        let switch = |flow: &Flow, to: &str| {
            let mut f = flow.clone();
            let inst = f.nodes.iter_mut().find(|n| n.id == "inst").unwrap();
            set(&mut inst.controls, "subflowId".into(), Value::from(to));
            f
        };
        let to_t = store.edited(&switch(&store.flow, "t"), &none);
        assert_eq!(edges(&to_t.flow), ["e7", "e13"], "s's ports are gone");
        let back = to_t.edited(&switch(&to_t.flow, "s"), &none);
        assert_eq!(edges(&back.flow), ["e7", "e13", "e1", "e3", "e6", "e14"]);
        let replaced = to_t.replaced(&switch(&to_t.flow, "s"), &subflows, &none);
        assert_eq!(
            edges(&replaced.flow),
            ["e7", "e13", "e1", "e3", "e6", "e14"],
            "a replacement keeps the removed wires"
        );

        // The same subflows: no sync, and the Replicator keeps the outputs the edit gives it.
        let mut stale = back.flow.clone();
        let rep = stale.nodes.iter_mut().find(|n| n.id == "rep").unwrap();
        set(&mut rep.controls, "_dynamicOutputs".into(), Value::array(Vec::new()));
        let kept = back.edited(&stale, &none);
        assert_eq!(
            *kept.flow.nodes.iter().find(|n| n.id == "rep").unwrap().control("_dynamicOutputs"),
            Value::array(Vec::new())
        );
    }
}
