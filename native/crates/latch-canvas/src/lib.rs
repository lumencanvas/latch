//! The 2D canvas's pixels on the CPU (docs/agents/plans/CANVAS2D_2026-12-16.md, layer 3). A node
//! draws on [`latch_core::canvas::Canvas2d`], which keeps what it did as calls; this crate is what
//! the browser does with them.
//!
//! - [`color`]: a CSS colour as Chrome's canvas reads one (`fillStyle`, `strokeStyle`,
//!   `shadowColor`), checked against a table recorded in Chrome (`native/defs/canvas-colors.json`).
//!
//! The raster itself (the drawing state, paths, shadows, `drawImage`) comes next (E.3), then text
//! (E.4).

pub mod color;
mod named;
mod space;

pub use color::Rgba;
