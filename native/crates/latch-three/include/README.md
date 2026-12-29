# latch-three's vendored headers

- `webgpu/webgpu.h`: webgpu-native/webgpu-headers at `a1dc77409bb2b8bd80540cbf4b8db219e123e909`
  (BSD-3-Clause, `webgpu/LICENSE`). three.c compiles against it, and `src/webgpu/ffi.rs` is
  generated from it (the command is at the top of that file).
- `GLES3/gl3.h`, `GLES3/gl3platform.h`: KhronosGroup/OpenGL-Registry `api/GLES3`, and
  `KHR/khrplatform.h`: KhronosGroup/EGL-Registry `api/KHR`, both `main` on 2026-12-18 (MIT and
  the Khronos licence in each file). three.c's GLES backend compiles in; `build.rs` defines every
  entry point as an abort, since LATCH draws with WebGPU.
- `latch_three_compat.h`: Dawn's `wgpuDeviceGetAdapter` and `wgpuAdapterGetInstance`, which
  three.c calls and webgpu-headers lacks.
