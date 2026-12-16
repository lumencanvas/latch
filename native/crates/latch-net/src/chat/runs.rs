//! services/ai/chatRuns.ts: replies from the engines other than WebLLM (your AI endpoint), per
//! node, in the states the WebLLM service reports, so the LLM nodes read either the same way. A
//! new reply on a node aborts the one before; Stop and delete abort too.
//!
//! A TypeScript module map, so it outlives Stop (which only stops replies) and goes when its node
//! does. Its reply loop applies each event as it arrives; here what arrived is applied when the
//! node next reads its state (or before Stop and delete), which only the node does.

use latch_core::net::{ChatStep, Net, Ticket};
use latch_core::shared::Shared;
use std::collections::HashMap;

/// `GenStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Idle,
    Unsupported,
    Loading,
    Generating,
    Done,
    Error,
}

/// `GenState`, as the nodes read it (its progress and model aside: no node shows them).
#[derive(Debug, Clone, PartialEq)]
pub struct GenState {
    pub status: Status,
    pub text: String,
    pub error: Option<String>,
}

/// `IDLE`.
pub const IDLE: GenState = GenState { status: Status::Idle, text: String::new(), error: None };

impl GenState {
    /// Loading or generating: what the nodes' Generating output shows.
    pub fn busy(&self) -> bool {
        matches!(self.status, Status::Loading | Status::Generating)
    }
}

/// Every node's reply state, and the replies in flight (`aborts`).
#[derive(Default)]
pub struct ChatRuns {
    states: HashMap<String, GenState>,
    runs: HashMap<String, Ticket>,
}

impl ChatRuns {
    /// `chatState(nodeId)`, with what its reply brought since applied first.
    pub fn state(&mut self, node: &str, net: Option<&mut dyn Net>) -> GenState {
        if let Some(net) = net {
            self.apply(node, net);
        }
        self.states.get(node).cloned().unwrap_or(IDLE)
    }

    /// `startChat` up to its run: the node's reply before is aborted (its steps go nowhere), and
    /// the node shows Loading. [`ChatRuns::started`] takes the new reply.
    pub fn begin(&mut self, node: &str, net: &mut dyn Net) {
        if let Some(old) = self.runs.remove(node) {
            net.chat_abort(old);
        }
        self.states.insert(node.to_owned(), GenState { status: Status::Loading, text: String::new(), error: None });
    }

    /// The reply the host started for `node`.
    pub fn started(&mut self, node: &str, reply: Ticket) {
        self.runs.insert(node.to_owned(), reply);
    }

    /// The reply loop: each chunk of text appends (Generating, even an empty one); the end is
    /// Done; a failure is Error with its message, the text so far kept.
    fn apply(&mut self, node: &str, net: &mut dyn Net) {
        let Some(&reply) = self.runs.get(node) else { return };
        for step in net.chat(reply) {
            let s = self.states.entry(node.to_owned()).or_insert(IDLE);
            match step {
                ChatStep::Text(t) => {
                    s.text.push_str(&t);
                    s.status = Status::Generating;
                }
                ChatStep::End => {
                    s.status = Status::Done;
                    self.runs.remove(node);
                    return;
                }
                ChatStep::Failed(e) => {
                    s.status = Status::Error;
                    s.error = Some(e);
                    self.runs.remove(node);
                    return;
                }
            }
        }
    }

    /// `stopChat(nodeId)`: its reply aborted; a reply still coming is Done with what it had.
    pub fn stop(&mut self, node: &str, net: &mut dyn Net) {
        self.apply(node, net);
        if let Some(reply) = self.runs.remove(node) {
            net.chat_abort(reply);
        }
        if let Some(s) = self.states.get_mut(node).filter(|s| s.busy()) {
            s.status = Status::Done;
        }
    }
}

impl Shared for ChatRuns {
    /// `gcChats`: nodes no longer in the flow are forgotten, their replies aborted.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            self.stop(&id, net);
            self.states.remove(&id);
        }
    }

    /// `stopAllChats`: every reply stops; the states stay.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let running: Vec<String> = self.runs.keys().cloned().collect();
        for id in running {
            self.stop(&id, net);
        }
    }
}
