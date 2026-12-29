//! `Intl.NumberFormat` and `Intl.Collator` as LATCH's executors use them, on ICU4X: Format Number
//! (`registry/data/format-number`) and Array Sort (`registry/data/array-sort`).
//!
//! V8 formats with ICU4C and its own copy of CLDR; this crate with ICU4X, Unicode's Rust ICU, and
//! the CLDR it compiles in. The algorithms follow ECMA-402 as V8 runs them (the shortest decimal
//! of a number, rounded half away from zero, padded to the digits asked for), and what V8 resolves
//! a locale to comes from V8 itself: `native/defs/intl.json` lists the languages it has data for
//! (anything else falls back to the default locale, as `Intl` does) and the few locales whose "not
//! a number" isn't `NaN`. The data can still differ where the two CLDR releases do, which
//! `_semantics/intl.json` measures (`latch-nodes/tests/semantics.rs`, `intl_number_formats`).
//!
//! Known gaps, measured there rather than hidden (2026-12-16 audit):
//! - Some 50 of V8's 240 languages (gsw, dz, agq, fur, kl, se, zgh, ...) have no data in ICU4X's
//!   compiled set, so they format with root's symbols and patterns. Closing this needs data
//!   generated for every CLDR locale (icu4x-datagen), not code.
//! - ICU's region-to-script aliases (uz-AF and pa-PK formatting in Arabic script) and some `-u-`
//!   keywords (`nu-fullwide`, arabext's own separators, `va-posix`) aren't applied.
//! - ICU4X's collation data is Unicode 18, Node's ICU 77 is 16: characters new in 17 and 18 sort
//!   by script here, after Han by code point in V8.
//! - A live run's default locale comes from `LANG`; a macOS app started from Finder has none.
//!
//! The default locale is the host's: a replay's is the one its vectors were recorded in, a live
//! run's the system's (`latch_core::clock::system_locale`).
//!
//! In a page the browser's own `Intl` does it ([`latch_core::host::ScriptHost`]), and none of this
//! is built.

#[cfg(not(target_arch = "wasm32"))]
pub mod collate;
#[cfg(not(target_arch = "wasm32"))]
mod locale;
pub mod nodes;
#[cfg(not(target_arch = "wasm32"))]
pub mod number;
mod order;

use latch_core::registry::Ported;
#[cfg(not(target_arch = "wasm32"))]
pub use locale::{BAD_LOCALE, resolve};
#[cfg(not(target_arch = "wasm32"))]
pub(crate) use locale::{data, lookup};
pub use order::order;

/// The nodes this crate ports.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    nodes::NODES.iter()
}
