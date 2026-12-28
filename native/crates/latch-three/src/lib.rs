//! LATCH's 3D, N9 (`docs/agents/plans/N9_3D_2026-12-18.md`): three.c, three.js r187's API in C
//! (`native/third_party/three.c`, from the fork `virgilvox/three.c`), drawing with its WebGPU
//! backend on latch-gfx's wgpu device. three.c calls webgpu.h; [`webgpu`] is a webgpu.h on the
//! wgpu crate, so both draw on one device and a 3D render is a `wgpu::Texture` the effects read.

#[cfg(feature = "gpu")]
pub mod webgpu;

/// The runtime program builder's JS.
#[cfg(feature = "gpu")]
#[allow(non_upper_case_globals)]
mod builder;

/// Where three.c's renderer gets the programs its tables lack: other threads, and the last run.
#[cfg(feature = "gpu")]
pub mod programs;
#[cfg(feature = "gpu")]
mod workers;

/// three.c's API (`three.h`).
#[cfg(feature = "gpu")]
#[allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code, unsafe_op_in_unsafe_fn, clippy::all)]
pub mod sys;
