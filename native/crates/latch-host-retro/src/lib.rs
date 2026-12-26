//! The Emulator node's host, natively: a libretro frontend (on `libretro.h`'s ABI, MIT) for the
//! cores EmulatorJS runs, each game in a helper process of its own so a crashing core can't take
//! the flow with it. `latch run` is its own helper (`latch __retro <core> <rom>`).
//!
//! - [`host::Retro`] is the [`latch_core::host::EmulatorHost`]: each node's surface, its game's
//!   newest picture, its sound resampled for the graph, the pads' changes sent down.
//! - [`helper::main`] is the helper: the core loaded with `libloading`, run at its frame rate.
//! - Cores are `runtime/retro/<platform>/<core>_libretro.<ext>` (`native/fetch-runtime.sh retro`).
//!   Software-rendered cores only, so N64 has none yet.

pub mod helper;
pub mod host;
pub mod libretro;
pub mod wire;

pub use host::{HelperCommand, Retro};
