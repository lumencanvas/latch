//! LATCH's nodes that run JavaScript: in QuickJS (the quickjs-ng fork, through `rquickjs`), and in a
//! page in the browser's own engine, which its host lends ([`ScriptHost`](latch_core::host::ScriptHost)).
//!
//! The nodes are written once, on either engine:
//! - [`code`]: Function and Expression, the user's code.
//! - [`formats`]: CSV, XML and YAML, on the app's own `services/data/formats.ts` and the
//!   libraries it loads.
//! - [`schedule`]: Schedule, whose cron patterns go through croner.
//! - [`llm_json`]: LLM → JSON, on the LLM nodes' engines (`latch_net::chat`), its shape and the
//!   reading of its replies on the app's own code.
//!
//! `page` is the browser's engine. `quickjs` is the native one, a module for each of the above: the
//! user's code has a runtime per node, with memory and time limits; the libraries one that every
//! node on them shares. Only native:
//! - [`audio_code`]: not a node, Audio Code's engine for a live host's audio graph.
//! - [`custom`]: custom nodes' executors in JavaScript (`custom-nodes/<package>/executor.js`),
//!   as the app's `compileExecutor` runs them, each node in its own runtime.
//! - [`ai_endpoint`]: not a node, an AI Endpoint connection's chat for a live host (the app's
//!   aiEndpointChat.ts and `@hackbuild/chat`), one runtime on its own thread per connection.
//! - [`model_files`]: not a node, three.js's own OBJ, FBX and USD loaders for a host without a page.
//! - [`canvas`] and [`three`]: a 2D canvas and three.js's objects for the code nodes' scripts, over
//!   the host's canvases and the flow's 3D store.
//! - `js`: what the runtimes share, their limits and how values cross into and out of them
//!   (`bridge.js`), as the vector recorder writes them. `host` gives a runtime that runs node code
//!   or a library on dates the frame's clock, random source and zone (`clock.js`).

#[cfg(not(target_arch = "wasm32"))]
pub mod ai_endpoint;
#[cfg(not(target_arch = "wasm32"))]
pub mod audio_code;
#[cfg(not(target_arch = "wasm32"))]
pub mod canvas;
pub mod code;
#[cfg(not(target_arch = "wasm32"))]
pub mod custom;
pub mod formats;
#[cfg(not(target_arch = "wasm32"))]
mod host;
#[cfg(not(target_arch = "wasm32"))]
mod js;
#[cfg(not(target_arch = "wasm32"))]
pub mod limit;
pub mod llm_json;
#[cfg(not(target_arch = "wasm32"))]
pub mod model_files;
#[cfg(target_arch = "wasm32")]
mod page;
#[cfg(not(target_arch = "wasm32"))]
pub mod quickjs;
pub mod schedule;
#[cfg(test)]
mod testing;
#[cfg(not(target_arch = "wasm32"))]
pub mod three;

#[cfg(target_arch = "wasm32")]
use page as engine;
#[cfg(not(target_arch = "wasm32"))]
use quickjs as engine;

use latch_core::registry::Ported;

pub use code::{CODE_DISABLED_KEY, CODE_DISABLED_MESSAGE};

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    code::NODES.iter().chain(formats::NODES).chain(llm_json::NODES).chain(schedule::NODES)
}
