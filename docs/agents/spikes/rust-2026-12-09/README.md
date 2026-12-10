# Rust-port spikes, 2026-12-09

Kept so they survive the scratchpad (a crash wiped the 2026-12-08 spike). None of this is built,
type-checked, linted or run by the app's scripts. Findings: `docs/agents/plans/RUST_REWORK_PLAN_2026-12.md` §1.4–1.5.

- `classify.mjs <repo> > nodes.json`: each node's import closure (value imports, no `.vue`), the
  packages and browser APIs it reaches. File-level, so an executor file shared by several nodes
  over-attributes (Delay "uses" Math.random through `engine/executors/timing.ts`).
- `grid.test.ts`: copy into `tests/unit/__spike__/`, run with `SPIKE_OUT=grid.json npx vitest run
  tests/unit/__spike__/grid.test.ts`. Runs every executor in plain Node (no DOM) over a generated
  input grid, twice, counting `Math.random` and clock reads. `fetch` and `WebSocket` are stubbed to
  throw so no node reaches the network. This is the TypeScript half of N0's vector export.
- `summarize.mjs`, then `buckets.mjs`: join the two into classes and port buckets
  (`buckets.json` is the 2026-12-09 result, node ids per bucket).
- `shaders.test.ts`: same way, with `SPIKE_OUT=<dir>`. Writes every built-in shader stage as the
  renderer wraps it (GLSL ES 1.0) and converted to Vulkan GLSL 450; then
  `naga --input-kind glsl --shader-stage frag x.frag x.wgsl` (naga-cli 31.0.1, `cargo install naga-cli`).
- `parity/`: the pixel diff. `src/main.rs` + `Cargo.toml` is the wgpu renderer (`cargo build
  --release`; `wgpu-render x.wgsl x.json input.rgba 256 out.rgba`). `shaderParity.ts` goes into
  `src/renderer/dev/__shaderParity.ts` on a dev server; `receiver.mjs` (port 5298) stores what it
  posts; then in the page console `(await import('/src/renderer/dev/__shaderParity.ts')).run()`.
  `diff.mjs` compares `chrome/` with `wgpu/`; `diff.json` is the 2026-12-09 result.
- `bellows-ffi/`: bellows' units natively from Rust vs the wasm build. `node ref.mjs
  <bellowsjs>/packages/bellows-wasm out/wasm`; `BELLOWS=<bellowsjs>/packages
  BELLOWS_FP_CONTRACT=off cargo build --release --features musl`; `target/release/bellows-ffi
  <manifest.gen.json> out/native`; `node diff.mjs out/wasm out/native`. Reads bellowsjs, writes
  nothing there; needs its `build/` (bellows.wasm and the generated wavetable header).
- `threec-wgpu-native/`: three.c's bench scenes on wgpu-native. Needs, side by side: a three.c
  checkout (`threec/`), wgpu-native built from source (`git clone --recurse-submodules
  https://github.com/gfx-rs/wgpu-native && cargo build --release`), `wninc/webgpu/{webgpu,wgpu}.h`
  symlinks to wgpu-native's `ffi/` headers (Dawn's include layout), and the Khronos GLES 3 + KHR
  headers in `glinc/` (the GLES backend still compiles in). `compile.sh <threec> <out>` builds
  libthree.a; compile `bench/scenes.c` and `host.c` with `-DT3_WGPU`; link with
  `-lwgpu_native -lz -lm` plus a stubs file defining every unresolved `gl*`/`physics*` symbol as an
  abort (generate it from the link errors). `host <scene> out.rgba [frames]`; `topng.mjs` to look.
  `results.txt` is the 2026-12-09 run over every scene.
