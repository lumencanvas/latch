//! The WebLLM service (services/ai/WebLLMService.ts). A page has it ([`Net::gpu_llm`]); a native
//! host has not, and is as a browser without WebGPU: a generation loads, then finds none. A
//! TypeScript singleton, so its per-node states are shared, and starting one node's generation
//! settles another's still loading.

use super::runs::{GenState, IDLE, Status};
use latch_core::net::Net;
use latch_core::shared::Shared;
use latch_value::Value;
use std::collections::HashMap;

/// What the service says when there is no WebGPU.
const NO_WEBGPU: &str = "WebGPU is not available in this browser";

#[derive(Default)]
pub struct WebLlm {
    /// `genToken`: each start, interrupt and Stop moves it on, so a check that comes back after
    /// one is ignored.
    gen_token: u64,
    /// `activeNodeId`.
    active: Option<String>,
    states: HashMap<String, GenState>,
    /// Generations waiting on the WebGPU check (an `await`): it comes back once the executor that
    /// started it has returned, so any later read or start finds it back (and the frame's end).
    checking: Vec<(String, u64)>,
}

impl WebLlm {
    /// The host's own service started on `node`'s `request`, else [`WebLlm::start`].
    pub fn start_on(&mut self, node: &str, net: Option<&mut dyn Net>, request: &Value) -> GenState {
        if let Some(net) = net
            && net.gpu_llm_start(node, request)
        {
            return self.state_on(node, Some(net));
        }
        self.start(node)
    }

    /// `node`'s state on the host's own service, else [`WebLlm::state`].
    pub fn state_on(&mut self, node: &str, net: Option<&mut dyn Net>) -> GenState {
        let Some(now) = net.and_then(|n| n.gpu_llm(node)) else { return self.state(node) };
        let status = match now.status.as_str() {
            "unsupported" => Status::Unsupported,
            "loading" => Status::Loading,
            "generating" => Status::Generating,
            "done" => Status::Done,
            "error" => Status::Error,
            _ => Status::Idle,
        };
        GenState { status, text: now.text, error: now.error }
    }

    /// `getState(nodeId)`, read by an executor after any that started a generation: their checks
    /// have come back. The executor that starts one reads what [`WebLlm::start`] returns instead.
    pub fn state(&mut self, node: &str) -> GenState {
        self.settle();
        self.states.get(node).cloned().unwrap_or(IDLE)
    }

    /// `startGeneration(nodeId, req)` without WebGPU: it supersedes the active node's generation
    /// (Done, if it was still loading or generating) and loads; once the check comes back it is
    /// Unsupported. Returns the state the starting executor reads, before the check is back.
    pub fn start(&mut self, node: &str) -> GenState {
        self.settle();
        self.gen_token += 1;
        if let Some(active) = self.active.as_deref().filter(|a| *a != node)
            && let Some(s) = self.states.get_mut(active).filter(|s| s.busy())
        {
            s.status = Status::Done;
        }
        self.active = Some(node.to_owned());
        self.states.insert(node.to_owned(), GenState { status: Status::Loading, text: String::new(), error: None });
        self.checking.push((node.to_owned(), self.gen_token));
        self.states[node].clone()
    }

    /// `interrupt(nodeId)`: a generation of this node's in flight is let go (Done, if it was still
    /// loading); the active one, if it is this node's, no longer is.
    pub fn interrupt(&mut self, node: &str) {
        self.settle();
        if self.active.as_deref() == Some(node) {
            self.gen_token += 1;
            self.active = None;
        }
        if let Some(s) = self.states.get_mut(node).filter(|s| s.busy()) {
            s.status = Status::Done;
        }
    }

    /// The checks come back: each generation not superseded since is Unsupported.
    fn settle(&mut self) {
        for (node, token) in std::mem::take(&mut self.checking) {
            if token == self.gen_token {
                let s = self.states.entry(node).or_insert(IDLE);
                s.status = Status::Unsupported;
                s.error = Some(NO_WEBGPU.to_owned());
            }
        }
    }
}

impl Shared for WebLlm {
    fn end_frame(&mut self) {
        self.settle();
    }

    /// `gc(validNodeIds)`: the states of nodes no longer in the flow go.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        self.states.retain(|id, _| valid(id));
    }

    /// `stopActive()`: nothing is active and every state goes.
    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.gen_token += 1;
        self.active = None;
        self.states.clear();
    }
}
