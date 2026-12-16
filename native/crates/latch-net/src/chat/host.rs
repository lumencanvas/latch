//! What a live host needs to run an AI Endpoint connection's chat, apart from who runs it: the
//! chat itself is the app's code in QuickJS (`latch_code::ai_endpoint`, which this crate can't
//! depend on), sending its requests through the host's HTTP (`live`'s, or a scripted one in the
//! adapter vectors). The host hands each reply a number, as it does publishes and fetches.

use latch_core::net::{ChatStep, Ticket};
use latch_value::Value;
use std::sync::Arc;

/// A response body read as the server sends it.
pub trait BodyReader: Send {
    /// The next bytes, waiting for them; `None` at the body's end; the error's message if the
    /// connection broke.
    fn next(&mut self) -> Result<Option<Vec<u8>>, String>;
}

/// The host's HTTP, for a chat's requests: what `fetch` does with a streamed body.
pub trait StreamingPost: Send + Sync {
    /// Send a request and wait for its response's head: its status and its body to read. `Err`:
    /// no response (what `fetch` rejects with: "Failed to fetch").
    fn post(
        &self,
        url: &str,
        method: &str,
        headers: &[(String, String)],
        body: &str,
    ) -> Result<(u16, Box<dyn BodyReader>), String>;
}

/// One AI Endpoint connection's chat (AiEndpointAdapter's `stream`), its replies numbered by the
/// host.
pub trait ChatConnection: Send {
    /// Start reply `reply`: `messages` and `opts` as the node gave them.
    fn stream(&mut self, reply: Ticket, messages: &Value, opts: &Value);
    /// What reply `reply` brought since last asked, in order: its text, then its end or failure.
    fn take(&mut self, reply: Ticket) -> Vec<ChatStep>;
    /// Reply `reply`'s signal aborted: nothing more comes from it.
    fn abort(&mut self, reply: Ticket);
}

/// What makes a connection's chat from its config (the app's `AiEndpointConfig`).
pub trait ChatHost: Send + Sync {
    fn connect(&self, config: &Value, transport: Arc<dyn StreamingPost>) -> Box<dyn ChatConnection>;
}

/// A host without a chat: every reply fails, saying so.
#[derive(Debug, Default)]
pub struct NoChat {
    replies: Vec<Ticket>,
}

/// What a reply on [`NoChat`] says.
pub const NO_CHAT: &str = "This host can't run an AI Endpoint";

impl ChatConnection for NoChat {
    fn stream(&mut self, reply: Ticket, _messages: &Value, _opts: &Value) {
        self.replies.push(reply);
    }

    fn take(&mut self, reply: Ticket) -> Vec<ChatStep> {
        let Some(i) = self.replies.iter().position(|r| *r == reply) else { return Vec::new() };
        self.replies.remove(i);
        vec![ChatStep::Failed(NO_CHAT.into())]
    }

    fn abort(&mut self, reply: Ticket) {
        self.replies.retain(|r| *r != reply);
    }
}
