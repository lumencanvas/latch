//! The 2D canvas's pixels on the CPU (docs/agents/plans/CANVAS2D_2026-12-16.md, layer 3). A node
//! draws on [`latch_core::canvas::Canvas2d`], which keeps what it did as calls; this crate is what
//! the browser does with them.
//!
//! - [`Surface`]: a canvas and its context, drawing [`latch_core::canvas::Op`]s as the HTML
//!   standard's drawing model says (`surface`), with the drawing state and each setter's rules
//!   (`state`), the current path (`path`), how much of each pixel a path covers (`coverage`),
//!   shadows' blur (`blur`) and the blend modes tiny-skia gets wrong (`blend`);
//! - [`color`]: a CSS colour as Chrome's canvas reads one (`fillStyle`, `strokeStyle`,
//!   `shadowColor`);
//! - text: the `font` shorthand ([`font`]), the faces a font comes to on the machine and their
//!   fallback ([`Fonts`], `fonts`), and a line set, measured ([`TextMetrics`]) and outlined as
//!   Blink does (`text`);
//! - [`png`]: a picture as a PNG and its data URL (`toDataURL`);
//! - [`Canvases`]: a host's canvases, for a renderer's canvas calls (it names and uploads their
//!   textures, and reads back the other sources).
//!
//! All are checked against what Chrome does, recorded in Chrome (`tests/chrome/*.ts` in the app,
//! `tests/chrome.rs`, `tests/pixels.rs` and `tests/text.rs` here).

mod blend;
mod blur;
mod canvases;
pub mod color;
mod coverage;
pub mod font;
mod fonts;
pub mod jpeg;
mod named;
mod path;
pub mod png;
mod space;
mod state;
mod surface;
mod text;

pub use canvases::Canvases;
pub use color::Rgba;
pub use fonts::Fonts;
pub use surface::{Image, Images, NoImages, Surface};
pub use text::TextMetrics;
