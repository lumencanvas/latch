//! LATCH's nodes that run JavaScript, in QuickJS (the quickjs-ng fork, through `rquickjs`):
//!
//! - [`code`]: Function and Expression, the user's code, each node in its own runtime with
//!   memory and time limits.
//! - [`formats`]: CSV, XML and YAML, on the app's own `services/data/formats.ts` and the
//!   libraries it loads, in one runtime they share.
//! - [`schedule`]: Schedule, whose cron patterns go through croner ([`cron`]), in one runtime
//!   every Schedule shares.
//! - [`llm_json`]: LLM → JSON, on the LLM nodes' engines (`latch_net::chat`), its shape and the
//!   reading of its replies on the app's own code, in one runtime every such node shares.
//! - [`audio_code`]: not a node, Audio Code's engine for a live host's audio graph.
//! - [`custom`]: custom nodes' executors in JavaScript (`custom-nodes/<package>/executor.js`),
//!   as the app's `compileExecutor` runs them, each node in its own runtime.
//! - [`ai_endpoint`]: not a node, an AI Endpoint connection's chat for a live host (the app's
//!   aiEndpointChat.ts and `@hackbuild/chat`), one runtime on its own thread per connection.
//!
//! [`canvas`] and [`three`] give the code nodes' scripts a 2D canvas and three.js's objects
//! over the host's canvases and the flow's 3D store.
//!
//! [`js`] is what the runtimes share: their limits, and how values cross into and out of them
//! (`bridge.js`), as the vector recorder writes them. [`host`] gives a runtime that runs node code
//! or a library on dates the frame's clock, random source and zone (`clock.js`). Not for wasm32:
//! the browser runs all of this in its own engine.

pub mod ai_endpoint;
pub mod audio_code;
pub mod canvas;
pub mod code;
mod cron;
pub mod custom;
pub mod formats;
mod host;
mod js;
pub mod llm_json;
pub mod schedule;
#[cfg(test)]
mod testing;
pub mod three;

use latch_core::registry::Ported;

pub use code::{CODE_DISABLED_KEY, CODE_DISABLED_MESSAGE};

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    code::NODES.iter().chain(formats::NODES).chain(llm_json::NODES).chain(schedule::NODES)
}
