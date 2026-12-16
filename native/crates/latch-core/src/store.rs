//! The flow as the editor's store holds it while it runs (stores/flows.ts): the running flow and the
//! subflows it can run, migrated as a load leaves them, with every write to node data in them
//! (`applyNodeData`). The engine builds its graph from it, rebuilds from it after a write that
//! changes what a Subflow or Replicator node expands to (as the editor's watcher does), and gives
//! nodes its scenes and its nodes' data through a [`SceneView`].

use crate::expand::{REPLICATOR_TYPE, SUBFLOW_INSTANCE_TYPE};
use crate::flow::Flow;
use crate::registry::Executors;
use crate::scenes::SceneView;
use crate::trust::{CODE_DISABLED_KEY, code_key_of};
use latch_value::object::set;
use latch_value::{Map, Value};

pub(crate) struct Store {
    pub flow: Flow,
    pub subflows: Vec<Flow>,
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
    /// The flows as a load leaves them ([`crate::graph::migrated`]).
    pub fn new(flow: &Flow, subflows: &[Flow], make: &dyn Executors) -> Store {
        Store {
            flow: crate::graph::migrated(flow, make),
            subflows: subflows.iter().map(|f| crate::graph::migrated(f, make)).collect(),
        }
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
