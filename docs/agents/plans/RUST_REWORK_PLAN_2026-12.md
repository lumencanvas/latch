# The Rust rework: a deep-dive plan (2026-12-08, evidence added 2026-12-09)

Builds on `RUNTIME_NATIVE_RUST_2026-12.md` (the research and the hybrid recommendation) and
`RUNTIME_TARGETS_2026-12.md` (the runtime design, phases R0–R8). That research was desk work;
this plan adds evidence from three checks run today (§1), then sets out the architecture,
the order of work with exit criteria, and the decisions that are his.

**In one line:** build a Rust `latch-core` that runs LATCH's v2 flows and is checked against
the TypeScript executors by generated vectors. It ships first as a `latch run` target; graphics,
audio, AI and devices follow class by class. The editor keeps running TypeScript until native
coverage makes a switch worth it.

**Where it stands (2026-12-10):** the work happens on the long-lived branch `rust-rework` (draft
PR #33), started from `main` once everything before it was merged and live (1.20.1 on
latch.design, the spikes in #32). `main` stays the shipping TypeScript app and gets merged into the
branch as it moves. N0 is built (§5): `native/` replays vectors recorded from the TypeScript tests,
in CI.

---

## 1. Evidence gathered today

### 1.1 Porting pure nodes is mechanical; JS semantics are the real work

**Spike:** `map-range`, `smooth`, `lfo`, `sample-hold` and `string-template` were ported to Rust
(scratchpad `latch-core-spike/`, never committed and since lost with that scratchpad; N0 rebuilt
the same five properly in `native/`, §5).
- A temporary vitest file ran the real TypeScript executors over case grids. Inputs covered
  `'3abc'`, `' 4 '`, `''`, `NaN`, `±Infinity`, `-0`, `1e21`, `5e-324`, `null`, `undefined`,
  objects, arrays and `"$&"`; the stateful nodes ran over 9–40 frames with uneven `deltaTime`
  and a reset. The cases went into `vectors.json`.
- A Rust test replayed them (`cargo test --release`, rustc 1.95).

| Node | Outputs compared | Bit-exact | Others |
|---|---:|---:|---|
| map-range | 68 | 68 | — |
| smooth (state, `pow`) | 216 | 216 | — |
| lfo (state, triggers, `sin`) | 1,600 | 1,586 | 14 within 2 ulp |
| sample-hold (edge state, any value) | 11 | 11 | — |
| string-template (JS string forms) | 14 | 14 | — |

**What it says:**
- **The executors port line for line.** All five passed on the first run. They take 122 lines of
  Rust (`lib.rs`, including the context and the five nodes); the TypeScript executors run 10–40
  lines each.
- **The cost sits in a small shared layer, written once.** `value.rs` is 51 lines and holds the
  JS semantics LATCH relies on: `parseFloat` (prefix parse), `Number#toString` (through the
  `ryu-js` crate: `1e21` gives `"1e+21"`, `-0` gives `"0"`), `JSON.stringify`, and `isHigh`.
  The context reads `input ?? control`, as `ctx.num`, `str` and `bool` do.
- **Two traps were found.**
  - `serde_json` parses floats lossily unless the `float_roundtrip` feature is on. Without it,
    204 more outputs differed by up to 3 ulp, which looked like a math difference and wasn't.
  - `sin` differs from V8 by up to 2 ulp, because V8 uses its own fdlibm port and Rust uses the
    platform libm. The parity policy needs either an ulp tolerance for transcendental functions
    or a port of V8's `ieee754` functions. A tolerance is simpler, and no LATCH output depends
    on the last bit.
- **The codebase holds more semantics traps:**
  - **387** `(x as number) ?? d` casts in **100** files. These are JS `ToNumber` on arithmetic,
    not `ctx.num`, so `'x'` becomes NaN and `''` becomes 0.
  - **45** nodes read `performance.now()` / `Date.now()`; R1 moves them to `ctx.now`.
  - **3** nodes use `Math.random`.
  - **20** executors are async.
  - **114** nodes keep state through `defineNodeState`.

  Each needs a rule in the value layer, or the vectors will catch it.

### 1.2 The executor contract is small

`ExecutionContext` (`src/renderer/engine/context.ts`) has:
- `nodeId`, `inputs`, `controls`, `definition`;
- `deltaTime`, `totalTime`, `frameCount`, `connectedOutputs`, `overrides`;
- `num`, `bool`, `str`, `trig`, `level`, `connection`.

The engine is 2,580 lines across `src/renderer/engine/*.ts`, and its Pinia coupling is three
store imports in `ExecutionEngine.ts`. Node use, counted over `registry/**/node.ts`:

| Member | Nodes |
|---|---:|
| `inputs` | 206 |
| `nodeId` (state keys) | 191 |
| `controls` | 168 |
| `num` | 147 |
| `str` | 90 |
| `trig` | 57 |
| `bool` | 56 |
| `deltaTime` | 20 |

So the Rust `Ctx` mirrors it nearly one to one (§3.2).

### 1.3 three.c has no runtime GLSL; it has a way in for one

Read from `monteslu/three.c` at 18231f6 (2026-12-08), shallow-cloned into the scratchpad:
- **No `ShaderMaterial` or `RawShaderMaterial`.** Programs come from tables captured offline from
  three.js r187's node renderer. Custom shading is a TSL *extension*, also captured offline.
  `T3_BUILDER=1` builds missing material states at run time from an embedded three.js, but
  those are TSL and node-material states, not user GLSL (`include/three.h` ~1561–1600;
  `README.md` "Not covered yet").
- **Textures from the embedder:** `t3_texture_from_gl(gl_name, …)` and the WebGPU counterpart
  (`include/three.h` 285–315) let another renderer's output be sampled as a three.c texture.
  So user GLSL can run in a **raw pass beside three.c** that renders to a texture three.c
  samples. That matches what LATCH's shader nodes do: they render into a target that 3D nodes
  read.
- **macOS:** the GLES backend needs EGL and GLES 3 headers (`build.sh`), which a Mac doesn't
  have. On a Mac it's the WebGPU backend through Dawn (`WGPU=1`, `native-dawn` has
  `darwin-arm64`), or ANGLE. A Linux server uses Mesa EGL, which is what three.c's bench host
  targets.
- **Toolchain here:** cargo/rustc 1.95 (Homebrew), clang, cmake, macOS SDK 13.1, on macOS 12.7
  arm64.

### 1.4 Every node, run headless: the census (2026-12-09)

**Spike:** every one of the 408 executors ran in plain Node (no DOM), over a grid generated from
its definition: each input through a value set for its port type (`'3abc'`, `''`, `NaN`, `-0`,
`1e21`, `null`, `undefined`, objects, arrays), three frames a case with uneven `deltaTime`, twice,
counting `Math.random` and clock reads. Joined with each node's import closure (which packages and
browser APIs it reaches). Scripts: `docs/agents/spikes/rust-2026-12-09/`.

| Bucket | Nodes | Stateful | With tests | `node.ts` lines |
|---|---:|---:|---:|---:|
| Pure (deterministic, no browser, no heavy package) | 141 | 23 | 64 | 8,529 |
| Pure but reads the clock or `Math.random`, or throws on some inputs | 14 | 9 | 13 | 1,363 |
| Network and devices | 31 | 7 | 28 | 4,368 |
| Graphics (three.js, canvas, DOM) | 114 | 34 | 58 | 12,234 |
| Audio (Tone.js, bellows, Web Audio) | 70 | 27 | 36 | 7,938 |
| AI (Transformers.js, ONNX, MediaPipe) | 35 | 13 | 14 | 6,368 |
| Code (Function, Expression) and Audio Code | 3 | 1 | 3 | 202 |

**What it says:**
- **N2 is 155 nodes**, as estimated. Only 32 keep state and one is async, so most are pure
  functions of their inputs.
- **The generated grid alone gives 12,522 recorded frames and 33,310 output values** for them,
  in about 5 seconds, with no change to any test. The vector export's grid half is ~110 lines.
  Recording the existing tests as well (`runNode`) adds hand-chosen cases on top.
- **It finds bugs on the TypeScript side.** Six executors threw on an input of another type
  (the AI text nodes, the object path helpers, Color Ramp, Gamepad Visual, which also wrote to
  its upstream's output); fixed in 1.20.1. Three executor test files built fake contexts
  without `num`/`str` and so could not have caught them. Every grid failure is either a TS bug
  or a rule the value layer needs; both are worth knowing.
- **Determinism needs R1's `ctx.now` and a seeded `ctx.random`:** Random, Chance and Splat 3D
  draw `Math.random`; Clock, Cue List, Schedule, Live2D, MIDI File Recorder and Point Stream 3D
  read the wall clock (Clock through `new Date()`, which the counters don't see). 53 otherwise
  pure nodes read the clock at all.
- **Two modules touch `window` at import** (Function, Audio Code), so they can't even load
  headless. R1 makes those lazy.
- **Caveat:** the closure is per file; an executor file shared by several nodes over-attributes
  (Delay "reaches" `Math.random` through `engine/executors/timing.ts`). The run-time counters are
  the precise signal and the closure only sorts the heavy buckets.

### 1.5 LATCH's shaders through naga (2026-12-09)

**Spike:** every built-in shader stage (21 presets, 23 effects, multipass stages: 48), wrapped
exactly as `ThreeShaderRenderer.compileShader` wraps it (GLSL ES 1.0, Shadertoy mode), then
rewritten mechanically to Vulkan GLSL 450 and translated by naga 31.0.1 to WGSL.

- **48 of 48 translate and validate** (about 5,500 lines of WGSL).
- **The rewrite is small:** loose uniforms into one uniform block; each `sampler2D` split into a
  `texture2D` and a `sampler`, rejoined by a `#define name sampler2D(name_t, name_s)`;
  `texture2D(`/`textureCube(` calls to `texture(`; `varying` to `in`; `gl_FragColor` to an `out`.
  Nine shaders have `bool` uniforms, which WGSL doesn't allow in a uniform buffer: they go in as
  `int` with a `#define name (name_i != 0)`. A palette array (`vec3[8]`) in the block is fine.
- **Found on the way:** the renderer took any shader containing the text `void main` as one with
  its own `main()`, and `mainImage` contains it; with Shadertoy off, a `mainImage` shader failed
  to compile. Fixed in 1.20.1 (`hasOwnMain`).
- **Not yet shown:** (a) user-written shaders, which may pass `sampler2D` to functions or use
  GLSL ES 1.0 quirks the built-ins don't; needs a corpus (the shared-flows gallery, or Shadertoy
  shaders under a licence that allows it).
- **Pixels (same day, `spikes/rust-2026-12-09/parity/`):** every stage rendered twice at 256²,
  t = 1.25 s, from one input picture. Once by the app's own `ThreeShaderRenderer` in Chrome
  (WebGL 2 through ANGLE on Metal), once by a ~200-line Rust program: naga's WGSL on **wgpu 31**
  (Metal), with the uniform block laid out from naga's own reflection and filled with the
  values Chrome used.
  - **40 of 48 are bit-identical, and 6 more differ by at most 1/255** in a few pixels
    (Circles, CRT, Halftone, Kaleidoscope, Scanlines, Waves: rounding).
  - **Watercolor and Film Grain differ** (Watercolor up to 152/255 on 1.9% of channels, Film
    Grain up to 30 on 1.1%). Both use the `fract(sin(x) * 43758.5)` hash, which magnifies the
    last bits of `sin` of a large argument, and ANGLE and naga's MSL don't agree on those. It isn't
    a translation bug. A sin-free integer hash (PCG or similar) would make their grain identical in
    both, and on every GPU in the browser too. Noise and Voronoi, which hash differently, match.
  - **naga renames** a name that ends in a digit (`u_color1` → `u_color1_`); a native uniform
    setter has to look names up through that mapping (or through naga's reflection, as the spike does).

**What it says:** the raw pass (§3.4) is a ~60-line source rewrite plus naga, not a research
problem, for the shaders LATCH ships, and on a Mac it renders the same pixels as the browser
(46 of 48 exactly or within one step; the other two are a known hash, fixable on both sides). On a Mac it can render through **wgpu** (pure Rust, Metal),
which needs no prebuilt binary, unlike Dawn. And three.c targets `webgpu.h`, which
`wgpu-native` (Rust, built from source) also implements; whether three.c runs on it, given the
`webgpu.h` version drift between Dawn and wgpu-native, is unchecked.

### 1.6 bellows from Rust plays what the browser plays, bit for bit (2026-12-09)

**There is no Rust bellows.** bellowsjs's `docs/ENGINEERING.md` planned the wasm core in Rust;
what was built is the C++ of `bellows-embedded`, compiled to wasm by clang (+ rust-lld, musl
libm) behind a small C ABI (`bellows-wasm/src/abi.cpp`: `bw_voice_*`, `bw_fx_*`; `kernel.cpp`:
`bw_k_*`). That ABI is exactly what a native host needs.

**Spike** (`spikes/rust-2026-12-09/bellows-ffi/`): the same `abi.cpp`, `voices.cpp`,
`effects.cpp` and `banks.cpp` compiled natively by the `cc` crate and called from Rust; every
one of the 43 units (17 engines, note on at 220 Hz then off; 26 effects, over a fixed saw +
noise + click input), default params, 48 kHz, 300 blocks of 128, compared with the built
`bellows.wasm` in Node doing the same calls.

| Native build | Bit-identical to wasm | Worst unit |
|---|---:|---|
| clang defaults (FMA fusion on, Apple libm) | 3 of 43 | −82 dB (inaudible) |
| `-ffp-contract=off` | 15 of 43 | |
| `-ffp-contract=off` + musl libm (Rust's `libm` crate) | **43 of 43** | identical |

**What it says:**
- **N6 is a link step, not a port.** The C++ already runs everywhere bellows-embedded runs.
- **Native and browser can be held to the same samples,** like the shaders (§1.5): a CI row can
  render a score both ways and require equality. The three conditions:
  - no FMA fusion;
  - musl math (on a Mac, Apple clang also rewrites `sinf`+`cosf` to `__sincosf_stret` and
    `powf(10, x)` to `__exp10f`, which need routing back);
  - the 2048-point wavetable header ahead of the embedded 512 one, as `bellows-wasm/tools/build.mjs` arranges.
- **Left for the real N6:** the kernel layer (`bw_k_*`: channels, events, buses; it calls back
  to JavaScript for foreign units, `host_ch_*`, which a native host supplies or stubs), output
  through `cpal`, and whether to give up exactness for FMA speed on the Pi (−82 dB says it's
  safe to).

### 1.7 three.c runs on wgpu-native, built from source: no Dawn binary (2026-12-09)

**Spike** (`spikes/rust-2026-12-09/threec-wgpu-native/`): three.c at 77c795f compiled with
`T3_WGPU` against the `webgpu.h` of **wgpu-native** at 418b61e (gfx-rs, Rust, `cargo build
--release` from source), linked into a ~100-line C host that makes the instance, adapter and
device, then runs three.c's own bench scenes (`bench/scenes.c`) headless and reads the frame back.

- **Header compatibility is near total.** Every three.c source compiles unchanged against
  wgpu-native's header (with Dawn's `webgpu/webgpu.h` include layout, via a symlink). Only two
  Dawn functions are missing: `wgpuDeviceGetAdapter` and `wgpuAdapterGetInstance`. three.c uses
  them only to reach the instance while it waits for a readback, so the host defines them.
- **78 of 81 bench scenes render with no WebGPU error and no missing program:** lit, instanced,
  batched, textured, fog, directional/spot/point shadows, glTF (Cesium Man skinned, morph cube,
  water bottle), render targets, tone mapping, env maps, PMREM, physical lights, transmission,
  toon, IES, reversed depth, array camera, extensions. The three others are expected:
  `x1-texture-from-gl` and `q1-gpu-timer` call GL directly from the bench, and `00-empty` draws
  nothing to read back. (Physics scenes skipped: they need Box2D/Box3D checkouts.) The GLES
  backend is still compiled in; its GL entry points are stubbed to abort, and no WebGPU scene
  reached one.
- **Looked at, not yet diffed:** shadows, the PMREM roughness ladder, transmission and the
  skinned character render as they should (`four-scenes.png`). A pixel diff against three.js in
  Chrome (the `test/scenes/*.js` references) is the obvious next check.

**What it says:**
- **The Mac half of §1.3 is settled without a binary download:** three.c on wgpu-native on Metal.
  Dawn stays an option, not a requirement.
- **One device for everything:** wgpu-native is wgpu underneath, so the raw shader pass (§1.5)
  and three.c can share one device. The catch: three.c needs a `webgpu.h` device, and the Rust
  `wgpu` crate's objects aren't `webgpu.h` handles. So the native runtime drives the GPU through
  wgpu-native's C API (from Rust, via bindings), and runs the naga raw pass on that same device,
  handing its output to three.c with `t3_texture_from_wgpu`. That makes it one GPU stack, all of it Rust.
- **Upstream asks (three.c, his call):** a WebGPU-only build without GLES, and not depending on
  `wgpuDeviceGetAdapter`/`wgpuAdapterGetInstance` (e.g. take the instance in `t3_renderer_use_wgpu`).

---

## 2. Goals and non-goals

**Goals**
1. `latch run flow.latch`: one native binary (Linux x64/arm64 and macOS) runs a flow with no
   browser, starting with compute, timing, network and devices.
2. Native graphics: server-side and kiosk rendering on three.c, plus a raw shader path, with the
   pixels three.js r187 would give.
3. One behaviour, two implementations: every ported node is checked against its TypeScript
   executor by generated vectors, in CI, for as long as both exist.
4. The same core compiled to WebAssembly: for serverless event flows, and later for the
   editor.

**Non-goals for now**
- Rewriting the editor. Vue, Vue Flow, the node views and the Control Panel stay.
- Removing Tone.js. That is his decision (§8). The plan works either way.
- Bit-exact transcendental math (§1.1).

## 3. Architecture

### 3.1 Crates (one Cargo workspace, `native/` in the LATCH repo)

| Crate | Holds | Depends on |
|---|---|---|
| `latch-value` | `Value` (JS-shaped: undefined, null, bool, f64, string, array, ordered object, plus typed handles for textures, audio, buffers, devices), the JS coercions, `Number#toString`, `JSON.stringify`, `parseFloat`, `isHigh` | `ryu-js`, `indexmap` |
| `latch-defs` | Node definitions **as data**: generated JSON from the TypeScript definitions (§3.3); port types, coercion matrix, defaults, `version`/`migrate` table | `serde` |
| `latch-core` | Graph from the v2 document, expand subflows, topological order, frame clock and event clock, `Ctx`, `NodeState`, triggers and edges, overrides, errors, metrics sink, the control tree `/latch/<flow>/<node>/<control>` | `latch-value`, `latch-defs` |
| `latch-host` | The `EngineHost` / services traits from R1 and R4: storage, clock, logger, connections, devices, GPU, audio | — |
| `latch-nodes-pure` | The ~150 pure nodes (math, logic, string, data, timing, subflows) | core |
| `latch-net` | HTTP in/out, WebSocket, MQTT, OSC/UDP, CLASP (the CLASP router is Rust; check whether its crates include a client) | `reqwest`/`hyper`, `rumqttc`, `rosc`, CLASP crate |
| `latch-devices` | serial, MIDI, BLE, HID, camera | `serialport`, `midir`, `btleplug`, `hidapi`, `nokhwa` |
| `latch-gfx` | three.c through `bindgen` (`three-sys` and a safe wrapper), the raw shader pass (wgpu, or GL; GLSL through `naga`), the 2D canvas (tiny-skia first), texture handles shared by all three | three.c, wgpu/naga, tiny-skia |
| `latch-audio` | bellows through FFI to `bellows-embedded` (C++17), output through `cpal`; audio-rate graph separate from the frame graph | bellows C++, cpal |
| `latch-ai` | ONNX Runtime (`ort`) and `tokenizers`; LLMs through the AI Endpoint protocol | ort |
| `latch-code` | Function / Expression nodes in QuickJS (`rquickjs`), with memory and time limits | rquickjs |
| `latch-cli` | `latch run`, `latch check`, health, the control-tree server; a single static binary | all |
| `latch-wasm` | The core plus the pure, net and code crates for `wasm32` (serverless, and the editor later) | core |

### 3.2 The executor contract in Rust

```rust
pub trait Node: Send {
    /// One frame (or one event). Mirrors the TypeScript executor's return Map.
    fn run(&mut self, ctx: &mut Ctx) -> Result<Outputs, NodeError>;
    /// defineNodeState's dispose: runs on Stop and on delete.
    fn dispose(&mut self) {}
}
pub struct Ctx<'a> { /* inputs, controls, overrides, delta/total time, frame, now(), services */ }
impl Ctx<'_> { fn num(&self, id: &str, fb: f64) -> f64; fn str(..); fn bool(..); fn trig(&mut self, id: &str) -> bool; fn level(..); fn connection<T>(..) }
```

- **State moves into the node instance**, not a module-level map keyed by `nodeId`. The 114
  `defineNodeState` users map to fields, and `dispose` maps to `Drop`/`dispose`. The leak
  class (memory notes: resource leaks, the nanoid `_` GC bug) can't happen in this form.
- **Async executors (20)** become nodes that post results into an inbox the core drains each
  frame, as `engine/inbox.ts` does today. No `await` inside `run`.
- **Time:** `ctx.now()` comes from the host clock. A virtual clock makes tests and offline
  renders deterministic.

### 3.3 One source of truth for definitions

Definitions stay in `node.ts`. A build step (extending `npm run docs:llm`, which already walks
every definition) writes `native/defs/nodes.json`: ids, ports, types, controls with defaults
and ranges, versions. `latch-defs` embeds it. A drift test fails if a definition changes and the
JSON isn't regenerated. Executors are the only thing written twice, and the vectors (§4) keep
the two copies in step.

### 3.4 Graphics: three.c plus a raw pass

- **3D nodes (scene, mesh, material, light, camera, glTF and the rest):** build a three.c scene.
  The names follow three.js (`t3_mesh_new` for `new THREE.Mesh`), so ports are close to
  transliteration.
- **Shader, ISF and GLSL nodes:** render through a raw pass, either wgpu (with `naga` turning
  GLSL into WGSL) or GL on the same context. The result goes to three.c through
  `t3_texture_from_gl` / the WebGPU counterpart.
  - **Unsupported features:** wireframe, dithering, premultiplied alpha and an unblurred
    equirectangular background. Nodes or controls that use them are marked "browser only" in
    the capabilities (R0), so the planner (R5) keeps them in the browser.
- **2D canvas (51 files):** tiny-skia (CPU). Text uses `cosmic-text`. These get vectors of
  their own: pixel diffs with a tolerance.
- **One GPU device per process.** Textures are handles in it, which ends the "three WebGL
  contexts" problem (memory `latch-webgl-contexts`).
- **Backends:**
  - Linux server: Mesa EGL, GLES.
  - Mac: Dawn on Metal (WebGPU backend). Spike this first, because three.c's bench host is
    Linux.
  - Pi: GLES 3.1 (V3D).

### 3.5 Audio

There are two routes, and the choice is his (§8):
- **A. bellows only, natively.** The ~47 Tone.js files are re-expressed as bellows patches.
  Biggest single cost (XL), but audio would run on a server, a Pi and an ESP32.
- **B. Tone stays in the browser.** Audio nodes run natively only where bellows already covers
  them; the rest go to the browser or `chrome-host` (R3). Smaller (L), and it works today.

**Recommendation: B first.** Measure what share of real flows use Tone-only nodes, then decide
on A with that number.

### 3.6 AI and code

- **AI:**
  - `ort` with ONNX exports of today's Transformers.js models.
  - MediaPipe has no route. Use ONNX equivalents where they exist; which ones do is not checked
    yet, so that is part of N7. Nodes without one stay in the browser.
  - LLMs go through the AI Endpoint protocol, which already exists.
- **Code nodes:** QuickJS with limits. This answers decision 4 of the targets plan: sandboxed
  by default on servers. The `_codeDisabled` trust flag carries over unchanged.

## 4. The parity harness (built first, used for everything)

1. **Vector export (TypeScript side).** A vitest reporter mode, `LATCH_VECTORS=dir`, does
   three things:
   - it wraps `runNode`/`runFrames` in `tests/helpers/testNode.ts`, so **every existing node
     test also records its frames and outputs** into `vectors/<node>.json`, at no cost to the
     tests;
   - it runs a generated grid per node: each input over the value set from §1.1, each control
     over its default, min, max and an off-type value;
   - it covers the tests in `tests/unit/executors/<category>.test.ts`. That's where most
     pure-node tests live (math 130, string 106, data 73, timing 40), not in `node.test.ts`.
2. **Replay (Rust side).** `cargo test -p latch-nodes-* --features vectors` replays every file.
   Numbers must be bit-exact, except up to 4 ulp for outputs that pass through `sin`, `cos`,
   `tan`, `exp`, `log`, `pow` or `atan2`, which are marked per node. Strings and structures must
   be equal.
3. **Encoding:** `undefined`, `NaN`, `±Infinity` and `-0` get tags (`{"$undef":true}`,
   `{"$num":"-0"}`). Floats are parsed with `float_roundtrip`.
4. **CI:** a job exports the vectors, then runs cargo. A TypeScript change that alters
   behaviour fails the Rust side until it's ported. That's how the two stay one behaviour.
5. **Coverage report:** for each node, native or not, vector count, and status (exact, within
   ulps, or diverging). That report is what the planner's "has a native executor" flag (R0)
   reads.

## 5. Order of work

Each phase has an exit test. Sizes are for one person, from the evidence above. They are
estimates, not a schedule.

| Phase | What | Exit test | Size |
|---|---|---|---|
| **N0 Harness** ✅ 2026-12-10 | Vector export (§4), the `native/` workspace, `latch-value`, `latch-defs` generation and its drift test, CI job | the five spike nodes pass in CI from vectors the tests produced | 1–1.5 wk |
| **N1 Core** 🟡 started 2026-12-10 | `latch-core`: v2 document → graph, subflow expansion (`expandGraph.ts` port), order, frame and event clocks, triggers, overrides, errors, control tree; `latch run` for a flow of pure nodes, headless | every example flow made only of pure nodes runs, and outputs match a browser run of the same flow over 600 frames | 2–3 wk |
| **N2 Pure nodes** 🟡 started 2026-12-10 | the 155 pure nodes (§1.4: data 40, math 30, logic 23, inputs 14, timing 14, string 12, subflows 5, others 17), class by class; all vector files green | coverage report: 100% of pure nodes native, exact or within ulps | 3 wk |
| **N3 Net and devices** | HTTP, WebSocket, MQTT, OSC, CLASP; serial, MIDI, HID, BLE; a CONDUYT board over serial; QuickJS code nodes | an IoT flow (sensor → logic → MQTT → CLASP) runs on a Pi as one binary | 3–4 wk |
| **N4 Graphics I** | `three-sys`, the Mac (Dawn) and Linux (EGL) builds, a 3D scene node set, PNG/MJPEG out; raw shader pass; 2D canvas basics | three of LATCH's 3D examples render headless; pixel diff against Chrome within the parity tool's threshold | 4–6 wk |
| **N5 Planner hookup** | R0 capabilities read the coverage report; R5 places nodes native or in the browser; CLASP between the parts | a mixed flow runs split: native core plus browser face, wired by CLASP | 2–3 wk |
| **N6 Audio (route B)** | bellows through FFI and cpal; the bellows-backed audio nodes | a bellows patch flow plays on a Pi | 3–4 wk |
| **N7 AI** | `ort` plus ONNX exports for the most-used models; endpoint LLMs | object detection and an endpoint LLM in a headless flow | 3–4 wk |
| **N8 WASM** | `latch-wasm` for serverless (event clock) | an HTTP-in flow as a Worker under 128 MB | 1–2 wk |
| later | Graphics II (the rest of 3D, more 2D), audio route A if chosen, the editor running the WASM core | — | — |

**N0 as built (2026-12-10, branch `rust-rework`):**
- **Recording:** `tests/helpers/vectorRecorder.ts`, installed by `tests/setup.ts` when
  `LATCH_VECTORS` is set; `runNode`/`runFrames` record. A case is one node id's frames between
  resets; cases that read the clock (`impure`), share a node id with another node type (`dirty`)
  or hold values JSON can't (`opaque`) are recorded but skipped.
- **The grid:** `tests/unit/vectors/grid.test.ts`, and a table of JavaScript conversions:
  `tests/unit/vectors/semantics.test.ts`.
- **Native side:** `native/` (crates `latch-value`, `latch-core`, `latch-defs`,
  `latch-nodes-pure`). `cargo test` replays everything and writes `coverage.json`.
- **Definitions:** `npm run docs:native` writes `native/defs/nodes.json`; a snapshot test fails
  while it's stale.
- **CI:** Unit Tests uploads the vectors; Native Replay runs fmt, clippy and the replay, on a
  toolchain pinned to 1.95.0.
- **Result:** 1,311 frames over the five nodes. All are bit-exact except one LFO frame, 1 ulp off
  through `sin`. 1,532 conversion checks are exact. Two bugs injected on purpose were both caught.
- **Not covered yet:** the executor tests in `tests/unit/executors/*.test.ts` (most pure-node
  tests). They build contexts with `definition: {}` and call executors directly, so a hook can't
  tell which node ran. Moving them to `runNode` is mechanical and comes with each class in N2.

**N1 so far (2026-12-10):**
- **Loading:** `latch_core::flow` reads a v2 document: format and version checks, unique ids,
  wires to missing nodes dropped (`validateDocument`), endpoints split at the last `:`, reserved
  keys stripped, `savedVersion`'s rules.
- **Running:** `latch_core::engine` follows `ExecutionEngine`:
  - the run order is Kahn's sort in node order, and wires into `feedback` inputs don't order;
  - inputs are read wire by wire, with `coerceToPortType` and `multiple` collection;
  - controls are definition defaults, then saved values, with blank numbers left on the default;
  - delta is clamped to 0.25 s, and the first frame is 1/60;
  - a node that throws keeps its outputs, and nodes on a loop never run.
  A node saved at an older data version is refused until migrations are native.
- **Error events:** each node's error (thrown, soft `error`/`_error`, or on a loop) is reported
  after it runs under its label, and only changes become events (`latch_core::errors`, as
  `errorEvents.ts`). Stop clears them, and the next run starts after the last one.
- **Checking:** `tests/unit/vectors/flows.test.ts` records two hand-written flows through the real
  engine on a mocked clock (120 frames, uneven steps including 0 and 300 ms). The Rust replay
  matches every node every frame: one flow exactly, the oscillator flow exactly except where
  `sin`'s last bit spreads downstream (14 of 840 outputs, all within 1e-12).
- **`latch` CLI:** `latch check` and `latch run` (JSON lines, simulated clock, `--only`,
  `--allow-missing`).
- **Math:** nodes use the `libm` crate, not `f64::sin` (platform libm, so platform-dependent).
  Across ~2,000 inputs per function, it beat the platform libm at matching V8 in most functions.
  Against Apple's libm (Node 22) it won 21 of 22, with `sqrt` tied. Against glibc (Node 24, CI)
  it won 15, tied 4 and lost 3 (`tanh`, `log10`, `pow`; glibc's `pow` matches V8's on every
  input). An exact match would mean porting V8's own routines. Some of those come from glibc
  (LGPL), so that's a licensing question first, for later. With it all 1,311 N0 frames are bit-exact against Node 22. CI runs Node 24, whose
  `sin` differs from 22's in the last bit, so the ulp allowances stay.
- **Subflows:** `latch_core::expand` is `expandGraph.ts` line for line: the same node and wire
  order (it decides run order and which wire wins), ids (`inst/inner`, `rep#k/inner`), the shared
  5,000-node budget, depth and self-containment checks and their messages, an instance's own
  values (`_instanceValue`, number/string/boolean ports only), `_spreadIndex`, `_copyIndex`,
  `_copies`. `Flow::from_file` reads multi-flow files with ports normalized as `normalizeV2Doc`
  does. The engine folds each visible instance's outputs and first inner error after every frame,
  and a node's error badge now follows the runtime store's `lastError` (thrown, else soft, else
  the loop message). The flow recorder loads files through `migrateToExport`, records the
  expanded nodes and every error badge, and the replay compares both. Five subflow flows, 25
  deliberate breaks, all caught.
- **Overrides:** `Engine::set_override`/`clear_override`/`clear_all_overrides` follow
  `engine/overrides.ts` and `executeNode`: laid over the controls each run except blank numbers
  (an unset one does set, unlike a saved value), and ranked above a wired input by the readers.
  `overrides.latch` drives them from a `testScript`. 6 deliberate breaks, all caught.
- **A live engine:** `Engine::update_graph` is `updateGraph`. An edit (a control changed, nodes
  or wires added or removed) rebuilds the order and wires and keeps everything held per node id
  for the ids still there:
  - its state, while its type is the same;
  - its overrides, trigger edges and badge;
  - its outputs, which `nodeOutputs` keeps even for removed ids, so an id added back shows its
    old outputs until it runs.

  Removed ids are disposed, and their current errors go with no event. Stop keeps badges, as the
  runtime store does. A `testScript` can now Stop and Play (`restart`) and edit the graph
  (`graph`); `live-edits.latch` does both. 9 deliberate breaks: 8 caught, and the ninth
  (keeping a running node's badge) can't be seen, since it runs and sets its badge in the same
  frame.
- **Exit test, first part:** every gallery snippet made only of ported nodes is recorded for 600
  frames. Three are (lfo-scope, ramp-laps, value-threshold, once monitor and oscilloscope were
  ported), and all three match: 7,200 node outputs, 20 within 1e-12 downstream of `sin`.
- **Left in N1:**
  - button presses (`takePress`), control writes from the editor between frames, and the
    begin/end-frame hooks and `connectedOutputs` that Send/Receive and audio need. They come with
    the first nodes that use them;
  - the event clock: the graph run once per event (`RUNTIME_TARGETS_2026-12.md` §7). Nothing in
    the TypeScript engine does this yet, so there's no behaviour to match; it's a design for the
    server runtime (N8), and his call;
  - deferred async results (`engine/inbox.ts`). No pure node uses them: the census's one async
    pure node, schedule, is async only in its Fire now action, not its executor. They come with
    the service nodes (HTTP, inference);
  - migrations: no ported node is past data version 1, and the five nodes with a `migrate()`
    (audio-analyzer, bellows-workstation, conduyt-board, emulator, shader) aren't pure, so
    migrations come with them;
  - the special outputs (`_controlUpdates`, `_dynamicInputs` and the like), which write back to
    the document. Only shader, bellows-workstation, eeg-classify and mouth-calibrate emit them, so
    they come with those nodes;
  - the 600-frame comparison over example flows grows with N2: each snippet joins once its
    nodes are ported.

**N2 so far (2026-12-10):** 130 (128 of the 155, plus monitor and oscilloscope).
- **Ported:** math (all 30), logic (all 23), string (all 12) and data (33 of 42: arrays but sort,
  objects, conversions, JSON, router, to-array, batch/join/split, debounce and throttle), code's four plain nodes (counter, template,
  toggle, value-delay), the control-only inputs (constant, slider, knob, textbox, trigger,
  xy-pad, keyboard), and timing's clocks and sequencers (start, interval, delay, timer,
  metronome, step-sequencer, euclidean, tap-tempo, ramp, timeline, time, cue-list, repeat; the
  curve helpers in `curve.rs`). Grid stories can give `performance.now()` per frame (`timed`
  sets it to the frame time), which is how cue-list and repeat are driven. The five subflow
  nodes (subflow, subflow-input, subflow-output, replicator, copy-index) came with N1's
  expansion.
- **Clock readings** are recorded and replayed like random draws (`dateNow`, `perfNow` per
  frame; `Ctx::date_now`/`performance_now`; the engine's `SystemClock`). Cases are no longer
  skipped for reading the clock, which opens cue-list, repeat and schedule. Each mirrors its `node.ts` or shared executor line by line, including raw control
  reads that take part in JavaScript's coercions, and the places it throws.
- **Value layer:** `latch-value` gained `==` and relational comparison, `JSON.parse` with V8's
  key order, `toFixed`/`toExponential`, ToInt32, UTF-16 string operations and ECMAScript regular
  expressions (the `regress` crate; code units without `u`, as V8). Tables recorded from V8 check
  it: 1,369 comparison pairs, 45 JSON texts and 5,718 regex rows (construction, `exec`, eleven
  kinds of replacement, two splits), none differing.
- **Grid:** text and data controls also get patterns, separators and JSON, and a per-node table
  adds control combinations the one-at-a-time cases miss (regex with Use Regex on, Check All with
  several conditions, deep equality).
- **Random numbers:** the recorder keeps each frame's `Math.random()` draws (a flow's in run
  order) and the replay hands them to `ctx.random()`, failing on a draw too many or too few; the
  engine draws from a seeded xoshiro256** (`latch run --seed`). `random`'s seeded Uniform hashes
  through `sin`, so it is compared within a relative 1e-9. A third hand-written flow
  (`native/flows/dice.latch`) runs `random` in all four kinds and `chance` through the engine.
- **Catch Errors:** reads the engine's error events. A recorded frame keeps the error state
  whenever there is any, and `loops-and-oddities.latch` now has an error that appears and
  clears, a renamed node and three Catch Errors.
- **More V8 tables:** `parseInt` (37 texts × 22 radixes) and `JSON.parse`'s error messages (78
  bad texts: which failure, position, line and column, context). V8's own `parseInt` differs by
  CPU above 2^53: arm64 builds fuse a multiply-add that x86-64 builds don't, so the native side
  follows its CPU, and both pass.
- **Replay** (at `e70075ff`, after the grid crossed every pair of inputs): 66,161 frames over the
  130 nodes, 66,152 bit-exact and 9 within tolerance (`power` and `trig` by one ulp, `random`'s
  seeded hash); none differ. Thirteen flows match, outputs and error badges: ten hand-written
  (one edits the graph while it runs) and three gallery snippets.
- **Known differences** (in `native/README.md`): a lone surrogate is U+FFFD natively; inherited
  properties read as undefined; arrays have no holes. (Since `c7371103` arrays and objects are
  shared, so two references to one value are `===`, as in JavaScript.)
- **Data left (9):** `array-sort` and
  `format-number` use `Intl.Collator` and `Intl.NumberFormat`, which need an ICU decision (ICU4X
  is the likely answer); `csv`, `xml`, `yaml` and `html-select` need parsers matching
  `services/data/formats`; `store`, `scene-morph` and
  `texture-to-data` need services or textures.
- **Stateful scenarios:** the grid's `SEQUENCES` table drives nodes like batch through
  explicit multi-frame stories. A deliberately broken port is run against each story to check
  it catches what it is for (JavaScript's `||` skipping a trigger's edge, a float time boundary,
  `Number.isFinite` not coercing, a raw control kept as state, inherited names in a template).
- **Left of the census (27):** timing's schedule (needs local time zones); the music-theory timing nodes the census put
  elsewhere; browser-backed inputs (key input, pointer, gamepad,
  location, device motion); data's 9; and the census's mis-bucketed service nodes (llm, mqtt,
  websocket, ffmpeg-convert, gpu-particles), which aren't pure at all.
- **Next:** the nodes that bring more gallery snippets in. Of the 107, the next nearest need
  `main-output` or `audio-output` (output nodes, which need a headless meaning: a sink that
  records, or a frame dump), or a service node (shader, synth, http-request, mqtt, midi-input).
  Also open: schedule (time zones, cron, sun), the ICU decision (array-sort, format-number), and
  his call on the event clock.

**Totals:**
- **N0–N3:** about 9–12 weeks. This gives a useful native `latch run` for compute, network,
  IoT and devices.
- **Through N5:** about 4–5 months, adding server-side 3D and split deploys.
- **N6–N8:** another 2–2.5 months.

These are close to the earlier estimate. The port spike makes N2 more certain. Graphics is less
certain, because of the raw-pass and Mac questions in §1.3.

**Where it fits the targets plan:**
- N0–N2 can stand in for most of R1's purpose, a core that runs outside the editor, but R1's
  TypeScript extraction is still worth doing. It's what lets the editor and the `chrome-host`
  target (R3) run the same flows. They run in parallel.
- N3 is R2 and R4, done natively.

## 6. Risks

| Risk | Where | Mitigation |
|---|---|---|
| JS semantics drift (`as number) ??` ×387, string forms, key order) | N2 | the value layer and generated grids; any divergence is a failed vector, not a bug report |
| three.c is one maintainer, tracking one three.js release per series | N4 | pin it; vendor it; three.js r187 is ours too; a bump is a planned job, as three.js bumps are now |
| No runtime GLSL in three.c | N4 | the raw pass (§3.4); capability flags keep the rest in the browser |
| macOS GPU path untested | N4 | the Dawn spike first |
| Two languages for node authors | all | definitions stay TypeScript; the Rust executor is optional per node; the planner falls back to the browser; `npm run new-node` can emit a Rust stub when asked |
| Tone.js | N6 | route B first; decide A with data |
| MediaPipe | N7 | ONNX equivalents; otherwise browser only |
| Native packaging (code signing, notarizing, Pi builds) | N1+ | `cargo-dist` or plain cross builds; the desktop app already signs and notarizes |

## 7. Next steps

On `rust-rework`, in this order: **N1** (the graph core and `latch run` for pure-node flows, §5),
growing **N2** a class at a time as N1 needs nodes. The spikes below can run alongside.

### Spikes left (each S, outside the app)

Done 2026-12-09: the census and grid (§1.4, was spike 3), naga over the shaders and the wgpu pixel
diff (§1.5), bellows units through FFI (§1.6), three.c on wgpu-native from source (§1.7).

1. **three.c vs three.js, pixels:** the bench scenes on wgpu-native (§1.7) against
   `test/scenes/*.js` in Chrome, as §1.5 did for the shaders. Then one LATCH shader rendered by
   the naga pass on the same wgpu-native device and sampled by a three.c material.
2. ~~**N0 for real**~~: built 2026-12-10 (§5).
3. **bellows' kernel through FFI with cpal:** one patch out of the speakers, from the `bw_k_*`
   layer (§1.6 did the units).

## 8. Decisions that are his

1. ~~**Start the Rust core now (N0–N1), or after R1's TypeScript extraction?**~~ Now: he
   committed to the rewrite path on 2026-12-10, with all of it on its own branch.
2. **Audio route A (bellows only) or B (Tone stays in the browser)?** I recommend B first.
3. **Is three.c a dependency?** It would be pinned and vendored under `native/third_party`.
4. ~~**Where is the Rust bellows?**~~ Answered by reading bellowsjs (§1.6): there is none, and
   FFI to the C++ is bit-exact. Settled unless he has one elsewhere.
5. ~~**Does the `native/` workspace live in this repo or its own?**~~ This repo, on the
   `rust-rework` branch (2026-12-10).
6. **Licence for the native packages and any hosted runtime** (targets plan §12.1).
