//! bellows' audio kernel for LATCH's native host (N6, route B: docs/agents/plans/N6_AUDIO_2026-12-17.md).
//!
//! The app's bellowsjs 1.0.0 plays its kernel as WebAssembly built from bellows-embedded's C++ in
//! double. This links the same C++ (the `native/third_party/bellowsjs` submodule, at `v1.0.0`),
//! built as the module is (build.rs), and drives it with the same messages through a port of the
//! module's glue ([`Kernel`]), so a score plays the browser's samples.

mod ffi;
pub mod kernel;
mod libm;
pub mod message;
pub mod vocal;

pub use kernel::{Io, Kernel, Unit, units};
pub use message::{Event, FxSpec, Message, Zone};
