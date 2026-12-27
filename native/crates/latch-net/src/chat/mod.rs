//! The LLM nodes (registry/ai/llm, llm-json) on their engines. Your endpoint, an AI Endpoint
//! connection, is the one a native host runs: the host holds its URL, model and key and streams
//! the reply ([`latch_core::net::AiEndpoint`]). This GPU (WebLLM) and Chrome's built-in model
//! answer as they do in a browser without them.
//!
//! One file per TypeScript file: `engines` (packages/engine-ts/src/executors/chatEngines.ts), `runs`
//! (services/ai/chatRuns.ts), `webllm` (the WebLLM service without WebGPU), the LLM node, and
//! Character Chat (`character`) with its card library's macros and lorebook matcher (`lore`).
//! `agent` is the Agent node, whose runs are the host's.
//! LLM → JSON reads its replies with the app's own code in QuickJS, so it is latch-code's
//! (`llm_json`), on these engines. `host`: what a live host runs an AI Endpoint's chat with
//! (the chat is latch-code's `ai_endpoint`, the HTTP `live_chat`'s).

mod agent;
mod character;
pub mod engines;
pub mod host;
mod llm;
mod lore;
pub mod runs;
pub mod webllm;

use latch_core::registry::Ported;

pub const NODES: &[&[Ported]] = &[llm::NODES, character::NODES, agent::NODES];
