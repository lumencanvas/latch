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
    /// Runs that are one answer (an image question, `await out`), not a stream: what came so far,
    /// shown only at the end.
    asking: HashMap<String, String>,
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
        self.asking.remove(node);
        self.states.insert(node.to_owned(), GenState { status: Status::Loading, text: String::new(), error: None });
    }

    /// The reply the host started for `node`.
    pub fn started(&mut self, node: &str, reply: Ticket) {
        self.runs.insert(node.to_owned(), reply);
    }

    /// The ask (one answer) the host started for `node`: Loading until it ends.
    pub fn started_ask(&mut self, node: &str, reply: Ticket) {
        self.runs.insert(node.to_owned(), reply);
        self.asking.insert(node.to_owned(), String::new());
    }

    /// The reply loop: each chunk of text appends (Generating, even an empty one); the end is
    /// Done; a failure is Error with its message, the text so far kept.
    fn apply(&mut self, node: &str, net: &mut dyn Net) {
        let Some(&reply) = self.runs.get(node) else { return };
        for step in net.chat(reply) {
            let s = self.states.entry(node.to_owned()).or_insert(IDLE);
            if let Some(answer) = self.asking.get_mut(node) {
                match step {
                    ChatStep::Text(t) => answer.push_str(&t),
                    ChatStep::End => {
                        s.text = std::mem::take(answer);
                        s.status = Status::Done;
                    }
                    ChatStep::Failed(e) => {
                        s.status = Status::Error;
                        s.error = Some(e);
                    }
                }
                if s.status != Status::Loading {
                    self.runs.remove(node);
                    self.asking.remove(node);
                    return;
                }
                continue;
            }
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
        self.asking.remove(node);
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

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::net::{Connection, Fetched, Message, NoNet, Request, Settled, SocketEvent};
    use latch_value::Value;

    /// Replies whose steps the test hands over, and the aborts the runs sent.
    #[derive(Default)]
    struct Replies {
        steps: HashMap<Ticket, Vec<ChatStep>>,
        aborted: Vec<Ticket>,
    }

    impl Net for Replies {
        fn connection(&mut self, _: &str) -> Option<&mut dyn Connection> {
            None
        }
        fn listener_connection(&mut self, _: Ticket) -> Option<&mut dyn Connection> {
            None
        }
        fn take(&mut self, l: Ticket) -> Vec<Message> {
            NoNet.take(l)
        }
        fn unlisten(&mut self, _: Ticket) {}
        fn settled(&mut self, _: Ticket) -> Option<Settled> {
            None
        }
        fn fetch(&mut self, r: Request) -> Ticket {
            NoNet.fetch(r)
        }
        fn fetched(&mut self, _: Ticket) -> Option<Fetched> {
            None
        }
        fn cancel(&mut self, _: Ticket) {}
        fn answered(&mut self, _: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _: &str, _: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _: Ticket) -> Vec<SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _: Ticket, _: &[u8]) {}
        fn socket_close(&mut self, _: Ticket) {}
        fn chat(&mut self, reply: Ticket) -> Vec<ChatStep> {
            self.steps.remove(&reply).unwrap_or_default()
        }
        fn chat_abort(&mut self, reply: Ticket) {
            self.aborted.push(reply);
        }
    }

    fn status(runs: &mut ChatRuns, node: &str) -> Status {
        runs.state(node, None).status
    }

    /// The vectors can't press Stop; chatRuns.ts's `stopAllChats` and `gcChats`, as it has them.
    #[test]
    fn stop_ends_a_reply_still_coming_with_what_it_had() {
        let mut net = Replies::default();
        let mut runs = ChatRuns::default();
        for (node, reply) in [("a", 1), ("b", 2), ("c", 3)] {
            runs.begin(node, &mut net);
            runs.started(node, reply);
        }
        net.steps.insert(1, vec![ChatStep::Text("so ".into()), ChatStep::Text("far".into())]);
        net.steps.insert(2, vec![ChatStep::Text("all".into()), ChatStep::End]);
        net.steps.insert(3, vec![ChatStep::Failed("no".into())]);
        assert_eq!(runs.state("a", Some(&mut net)).status, Status::Generating);
        runs.dispose_all(&mut net);
        // Only the reply still coming is aborted; ended ones aren't, even unread.
        assert_eq!(net.aborted, vec![1]);
        assert_eq!(runs.state("a", None), GenState { status: Status::Done, text: "so far".into(), error: None });
        assert_eq!(runs.state("b", None), GenState { status: Status::Done, text: "all".into(), error: None });
        assert_eq!(
            runs.state("c", None),
            GenState { status: Status::Error, text: String::new(), error: Some("no".into()) }
        );
        // What a stopped reply sends later goes nowhere.
        net.steps.insert(1, vec![ChatStep::Text("more".into())]);
        assert_eq!(runs.state("a", Some(&mut net)).text, "so far");
        // A loading reply (nothing yet) is Done and empty.
        runs.begin("d", &mut net);
        runs.started("d", 4);
        runs.dispose_all(&mut net);
        assert_eq!(runs.state("d", None), GenState { status: Status::Done, text: String::new(), error: None });
    }

    #[test]
    fn a_node_gone_is_forgotten_and_its_reply_aborted() {
        let mut net = Replies::default();
        let mut runs = ChatRuns::default();
        runs.begin("a", &mut net);
        runs.started("a", 1);
        runs.begin("b", &mut net);
        runs.started("b", 2);
        runs.gc(&|id| id == "b", &mut net);
        assert_eq!(net.aborted, vec![1]);
        assert_eq!(status(&mut runs, "a"), Status::Idle);
        assert_eq!(status(&mut runs, "b"), Status::Loading);
        // A new reply on a node aborts the one before.
        runs.begin("b", &mut net);
        assert_eq!(net.aborted, vec![1, 2]);
    }
}
