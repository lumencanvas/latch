//! `catch-errors`: src/renderer/registry/logic/catch-errors/node.ts and logic.ts

use latch_core::errors::ErrorEvents;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::number::js_trim;
use latch_value::regexp::RegExp;
use latch_value::{Value, jsstr};
use std::sync::LazyLock;

const TRIGGER: f64 = 1.0;

static SEPARATORS: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"[,\n]+", "").expect("valid"));

/// `errorFilter`: "Webcam, abc123  Shader" → the names, ids and types watched; none watches all.
fn error_filter(spec: &str) -> Vec<String> {
    SEPARATORS
        .split(spec, None)
        .into_iter()
        .flatten()
        .map(|s| jsstr::to_lower(js_trim(&s)))
        .filter(|s| !s.is_empty())
        .collect()
}

fn watched(wanted: &[String], node_id: &str, node: &str, ty: &str) -> bool {
    wanted.is_empty()
        || wanted
            .iter()
            .any(|w| *w == jsstr::to_lower(node_id) || *w == jsstr::to_lower(node) || *w == jsstr::to_lower(ty))
}

/// Per node: the last error event it read and what it shows.
#[derive(Default)]
pub struct CatchErrors {
    seq: Option<u64>,
    message: String,
    node: String,
    node_id: String,
}

impl Node for CatchErrors {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let events: &ErrorEvents = ctx.errors();
        // From the start of this run: an error raised in the first frame, before this node ran, counts.
        let mut seq = self.seq.unwrap_or_else(|| events.run_start());
        let wanted = error_filter(&ctx.str("nodes", ""));
        let (mut caught, mut cleared) = (false, false);
        for e in events.since(seq) {
            seq = e.seq;
            if e.node_id == ctx.node_id || !watched(&wanted, &e.node_id, &e.node, &e.ty) {
                continue;
            }
            match &e.message {
                None => cleared = true,
                Some(m) => {
                    self.message.clone_from(m);
                    self.node.clone_from(&e.node);
                    self.node_id.clone_from(&e.node_id);
                    caught = true;
                }
            }
        }
        self.seq = Some(seq);
        // Counted from the live errors, so ones present before this node started count too.
        let active =
            events.current().filter(|(id, e)| *id != ctx.node_id && watched(&wanted, id, &e.node, &e.ty)).count();
        Ok(outputs([
            ("message", Value::from(self.message.as_str())),
            ("node", Value::from(self.node.as_str())),
            ("nodeId", Value::from(self.node_id.as_str())),
            ("trigger", Value::Num(if caught { TRIGGER } else { 0.0 })),
            ("cleared", Value::Num(if cleared { TRIGGER } else { 0.0 })),
            ("active", Value::Num(active as f64)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CatchErrors>("catch-errors")];
