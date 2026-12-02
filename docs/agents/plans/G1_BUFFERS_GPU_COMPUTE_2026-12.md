# G1: buffers and GPU compute (spike), 2026-12-04

Roadmap item G1 ("From the comparison review"): a **buffer** port type and a **Compute** node feeding
instanced points and particles, the answer to TouchDesigner's POPs. The review's open question: can
the *texture-bridge blocker* (`services/visual/rendererBackend.ts`, `tslShader.ts`) be crossed?

## What LATCH has today

- All 3D is Three.js r187 on **WebGL** (Scene 3D → Render 3D → a texture for the compositor). Three
  WebGL contexts, and a `THREE.Texture` isn't portable between them (memory: latch-webgl-contexts).
- Point data moves as JS arrays of `{x, y, z}` objects (`data` ports): Point Stream 3D → Instances
  3D (capped at 5,000), Line 3D, Lathe 3D. Fine for thousands, not for 100k+.
- Particles 3D is three.quarks on the CPU.
- The WebGPU seam is default-off and unused: `createWebGPURenderer`, a TSL material proof.
- The Shader node runs user GLSL already (GPU code; no JS, no DOM).

## Measured (Chrome 150, Apple M1, this machine; medians of 60 frames)

**Route A: compute on WebGPU, read back, draw in the existing WebGL scene.** A WGSL kernel moves N
particles (pos + vel, 32 bytes each), the buffer is copied to a staging buffer, `mapAsync`, then
uploaded into a WebGL2 buffer with `bufferSubData`:

| N | compute + readback | WebGL upload | total / frame | bytes |
|---|---|---|---|---|
| 10k | 0.51 ms | 0.02 ms | 0.53 ms | 0.3 MB |
| 100k | 2.14 ms | 0.21 ms | 2.46 ms | 3.1 MB |
| 1M | 15.2 ms | 4.4 ms | 19.8 ms | 30.5 MB |

Synchronous here (each frame waits for its own result). Reading back only positions (16 bytes) and
double-buffering the staging buffers (draw last frame's result, never wait) take most of the wait off
the frame: 100k is comfortable; 1M is the edge on an M1.

**Route B: render on WebGPU, bridge the picture into WebGL.** A 1080p WebGPU canvas copied into a
WebGL2 texture with `texImage2D(canvas)` each frame: **0.01 ms** at 720p and 1080p (a GPU-side copy;
the read-back pixel matched the frame just drawn, no GL error). **The texture bridge is crossable**:
the blocker was the raw `__webglTexture` handoff, not a fundamental limit; a canvas copy goes round it.

## Decision for the prototype

**Route A first.** It puts compute results *inside* the existing WebGL scene (lit, depth-sorted with
every other object, moved by Transform 3D, seen by the same Camera 3D), works with every 3D node
today, and is fast enough to 100k+. Route B is for later and is proven possible: a "Render on WebGPU"
layer (its own scene and camera, everything on the GPU, 1M+ points) composited as a texture; it can't
share depth with WebGL objects, so it's a different product decision (a separate layer, or moving 3D
to WebGPURenderer wholesale).

## Prototype scope (local branch `spike-g1` off `release-1.12`)

1. **`buffer` port type**: `{ data: Float32Array, stride, count, version }` (a number per item ×
   stride), with a port colour; connects only to `buffer` (and to `data`/`array` as a plain list, so
   existing nodes can read a small one).
2. **`services/gpu/compute.ts`**: one shared `GPUDevice` (lazy; null without WebGPU), a kernel
   runner with **double-buffered readback** (the frame takes the newest finished result, never
   waits), device-loss recovery, and freeing on Stop/delete (per-node state).
3. **Compute node** (`3d/compute-particles`… named in the build): a particle buffer (Count) moved by a
   kernel each frame. Kernels: built-in presets (Swirl, Fountain, Orbit) and **Custom WGSL**, a body
   over `p` (position), `v` (velocity), `i`, `t`, `dt`, `a..d` params, like the Shader node's GLSL.
   Inputs a–d, Reset. Output: Positions (buffer), Count.
4. **Points 3D** node: a `buffer` (or a `data` list) as `THREE.Points` (size, colour, additive glow)
   into Scene 3D, uploading the buffer straight into a `BufferAttribute`, no object arrays.
5. A WebGPU-less fallback: the presets also run on the CPU (small counts), so flows still open.

Not in the spike: TSL (it is authored as JavaScript, so a TSL kernel field would be a code-running
node: **the maintainer's call**), Route B, buffers between compute nodes (chains), Instances 3D
taking a buffer, saving buffers in flows (they are runtime data, never saved).

## Open questions for after the spike

- Route B as a layer, or WebGPURenderer for all 3D (a big migration; three r187 supports both)?
- Electron: WebGPU is on in Electron's Chromium; check the packaged app on Windows/Linux GPUs.
- Mobile Safari has WebGPU since iOS 26: the fallback path matters less each release.

## Spike result (2026-12-04, local branch `spike-g1`, 2dc555e)

Built as scoped: `buffer` port type, `services/gpu/compute.ts` (shared device, WGSL particle template,
double-buffered readback, device-loss rebuild), **GPU Particles** (Swirl / Fountain / Orbit / Custom
WGSL, a–d, Reset; CPU fallback to 20,000) and **Points 3D** (buffer or list → `THREE.Points`, upload on
version change). 7 tests, mutation-checked; gates and `vite build` green.

In the app (Chrome 150, M1), GPU Particles → Points 3D → Scene 3D → Render 3D → Output:

| Particles | fps |
|---|---|
| 200,000 | 60 |
| 1,000,000 | 60 |

The synchronous 1M figure above (19.8 ms) disappears once readback is double-buffered: the frame never
waits. A broken custom kernel reports WGSL's message at the body's own line. Route A is viable as the
product path; Route B stays proven for later.

**Before it could ship (the maintainer's calls):**
1. Whether to ship it at all, and in which release (it's the 3D track, not 1.12).
2. Buffer chains (one compute node into another) and Instances 3D taking a buffer: the next slice.
3. TSL authoring (JavaScript, so a code-running node) or WGSL only.
4. Check on Windows/Linux GPUs and in the packaged Electron app; a cold review.
