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
