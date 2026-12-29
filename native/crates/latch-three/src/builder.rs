//! The JS three.c's runtime program builder runs (`src/builder.c`'s `t3_builder_files`, which
//! three.c's own build writes as C with `tools/embed-builder.mjs`): its capture tools and three.js
//! 0.187.0's node renderer (`native/third_party/three-0.187.0`), and LATCH's generator extensions
//! (`extensions/<name>.mjs`, as `ext-<name>.mjs`: the builder loads one for a state with
//! `x<name>`), each with a NUL after it (`build.rs` copies them so), `len` counting without it.

use std::ffi::{c_char, c_uint};

/// `t3_builder_file`.
#[repr(C)]
pub struct BuilderFile {
    name: *const c_char,
    data: *const u8,
    len: usize,
}

/// The table, shareable: it is read-only.
#[repr(transparent)]
pub struct Files([BuilderFile; 17]);
// Safety: pointers to static, immutable bytes.
unsafe impl Sync for Files {}

macro_rules! file {
    ($name:literal) => {{
        const BYTES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/builder/", $name));
        BuilderFile { name: concat!($name, "\0").as_ptr() as *const c_char, data: BYTES.as_ptr(), len: BYTES.len() - 1 }
    }};
}

#[unsafe(no_mangle)]
pub static t3_builder_files: Files = Files([
    file!("builder-entry.mjs"),
    file!("capture-core.mjs"),
    file!("mock-gpu.mjs"),
    file!("program-model.mjs"),
    file!("gpu-answers.json"),
    file!("three.webgpu.js"),
    file!("three.core.js"),
    file!("three.tsl.js"),
    // LATCH's generator extensions (`extensions/`, embedded by `build.rs` as `ext-<file>`).
    file!("ext-glow.mjs"),
    file!("ext-heightfield.mjs"),
    file!("ext-heightwire.mjs"),
    file!("ext-quarks.mjs"),
    file!("ext-splat.mjs"),
    file!("ext-points.mjs"),
    file!("ext-depthpoints.mjs"),
    file!("ext-mtoon.mjs"),
    file!("ext-bump.mjs"),
]);

#[unsafe(no_mangle)]
pub static t3_builder_n_files: c_uint = 17;
