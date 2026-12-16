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
| host traits | The `EngineHost` / services traits from R1 and R4: storage, clock, logger, connections, devices, GPU, audio. In `latch-core`, each as it arrives (clock and random with N1, `net` for connections with N3), not a `latch-host` crate: every node crate already depends on core | — |
| `latch-nodes-pure` | The ~150 pure nodes (math, logic, string, data, timing, subflows) | core |
| `latch-net` | HTTP in/out, WebSocket, MQTT, OSC/UDP, CLASP (the CLASP router is Rust; check whether its crates include a client) | `reqwest`/`hyper`, `rumqttc`, `rosc`, CLASP crate |
| `latch-nodes` | Every native node, gathered from the node crates for a host; its tests are the replay and the registry checks | the node crates |
| `latch-devices` | serial, MIDI, BLE, HID, camera | `serialport`, `midir`, `btleplug`, `hidapi`, `nokhwa` |
| `latch-gfx` | three.c through `bindgen` (`three-sys` and a safe wrapper), the raw shader pass (wgpu, or GL; GLSL through `naga`), the 2D canvas (tiny-skia first), texture handles shared by all three | three.c, wgpu/naga, tiny-skia |
| `latch-audio` | bellows through FFI to `bellows-embedded` (C++17), output through `cpal`; audio-rate graph separate from the frame graph | bellows C++, cpal |
| `latch-ai` | ONNX Runtime (`ort`) and `tokenizers`; LLMs through the AI Endpoint protocol | ort |
| `latch-code` | Function / Expression nodes in QuickJS (`rquickjs`), with memory and time limits; CSV, XML and YAML on the app's own `formats.ts` and libraries, bundled (`npm run native:formats`) | rquickjs |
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
- **2D canvas (51 files):** tiny-skia (CPU). Text uses fontdb and harfrust, cosmic-text's own
  parts (2026-12-16: its harfrust is too old; `CANVAS2D_2026-12-16.md`). These get vectors of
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

**Status (2026-12-11, branch `rust-rework`).** What holds now; how it got here is in
`docs/agents/HANDOFF.md` and the git log. `native/README.md` documents how it works.

| Phase | Built | Left |
|---|---|---|
| N0 ✅ | The recorder (`tests/helpers/vectorRecorder.ts`; record shapes in `vectorFormat.ts`), the generated grid with each node's own scenarios (`node.vectors.ts`), V8 tables for the value layer, flows recorded through the real engine, CI (Unit Tests records, Native Replay replays on Rust 1.95.0) | — |
| N1 🟡 | Loading v2 documents and multi-flow files; subflow expansion line for line; the run order, input reading and coercion, controls and blank numbers; error badges and events; overrides; live edits (state carried by id, dormant state across a type change, stale outputs); shared state with the lifecycle hooks (begin/end frame, start, gc, Stop); the `latch` CLI (`check`, `run`) | The event clock (his call); migrations, with the first ported node past data version 1; special outputs (`_controlUpdates` and the like), with shader and the others that emit them; button presses and control writes between frames |
| N4 🟡 | The effect pass (`N4_GRAPHICS_2026-12.md`): `runImageFx` and the 30 single-preset visual nodes (`latch-gfx`), replayed exactly from a fake renderer's log; the `Gfx` trait and shared target bookkeeping; a wgpu renderer (`--features gpu`) with the GLSL ES → Vulkan GLSL rewrite (every preset stage through naga in CI); the pixel check against Chrome (46 of 48 stages exact or within 1/255; Film Grain and Watercolor are the sin-hash exceptions); `latch run --features gpu` draws, and `--png` writes textures | the rest of `visual`: `shader` (user GLSL), blend, blur, color-correction, displacement, transform-2d, feedback and frame-delay, the canvas nodes; output surface and Main Output; three.c (decision 3) and the 3D half |
| N3 🟡 | `latch_core::inbox` (`engine/inbox.ts`); `latch_core::net`, the host's connections, which a node pulls from at the start of its frame (messages its listeners kept, publishes that settled), with the shared dial throttle; `latch-net` with `mqtt`, `http-request` (the host's `fetch`, and requests through an HTTP connection's handle), `websocket` and `osc` (its own socket, through the host's node-owned sockets; the grid records its dials on the fake too); `http_conn`, `HttpAdapter` as functions, replayed from recordings of the real adapter (`_adapters/http.json`). Network stories (`net` in `node.vectors.ts`) run on a scripted fake (`tests/helpers/fakeNet.ts`) that logs both sides; the replay plays what happened before each frame and checks the node's calls. A live host (`latch_net::live`, `rumqttc`, TCP and WebSocket): `latch run --connections <file>` with the app's connection configs, tested end to end against an in-process broker; HTTP Request's direct URLs on any `--realtime` run (ureq, one thread per request), tested against an in-process server; HTTP and WebSocket connections from the connections file, tested the same way; TLS for `mqtts`, `wss` and `https`, on the system's certificates or `SSL_CERT_FILE`, tested through a TLS proxy with a CA made at test time; CLASP: the `@clasp-to/core` codec byte for byte (`_adapters/clasp-codec.json`), its client, the pool and eight signal nodes, replayed from stories on a scripted relay and run live against `clasp-router`; Function and Expression in QuickJS (`latch-code`), with memory and time limits | CLASP video (N4). Devices (`N3_DEVICES_2026-12.md`) are built: MIDI, serial, CONDUYT, all six BLE nodes with GATT answering across frames (`BLE_ASYNC_GATT.md`), and gamepad; live BLE (`--features ble`) and gamepads (`--features gamepad`) wait on checks with his hardware. `thermal-printer` and `stream-deck` are native too (2026-12-16); a live HID adapter for the deck waits on a check with his deck. Left: the MIDI file nodes (an asset contract) |
| N2 🟡 | 132 nodes: math, logic and string (all), data (33 of 42), code's counter, template, toggle and value-delay, the control-only inputs, timing's clocks and sequencers, the five subflow nodes, monitor, oscilloscope, send and receive | data's 9: `array-sort` and `format-number` (ICU, his call), `html-select` (native since 2026-12-16, `latch-html`; `csv`, `xml` and `yaml` run `services/data/formats` itself in QuickJS since 2026-12-16), `store`, `scene-morph`, `texture-to-data` (services, textures); timing's `schedule` (time zones); browser-backed inputs; the census's mis-bucketed service nodes, which belong to N3 |

**Replay** (2026-12-11, evening): 67,743 frames over the 133 nodes, 67,734 bit-exact and 9
within tolerance, none differing; 21 flows. That is every recorded frame of every ported node, and every
recorded flow, outputs and error badges. Nodes through `sin`, `pow` and the like may differ by a few ulps
(`Parity::Ulps`), `random`'s seeded hash by a relative 1e-9, and a flow downstream of either by
1e-12; nothing else may differ at all. Each engine rule was checked by breaking it on purpose and
watching a flow fail (`docs/agents/AUDIT_2026-12-10_rust-rework.md`).

**The N1 exit test** grows with N2: the gallery snippets made only of ported nodes (three so far:
lfo-scope, ramp-laps, value-threshold; and mqtt-listener, though with no broker in the test
process it only shows the node waiting for its connection) match the browser over 600 frames. The next nearest need an
output node with a headless meaning (`main-output`, `audio-output`) or a service node (shader,
synth, http-request, mqtt, midi-input).

**Checked by hand (2026-12-11):** the app in Chrome and `latch run` on one local broker
(`cargo run -p latch-cli --example broker`), each publishing to the other over WebSocket, both
ways, with the binary's connections file being the app's own `exportConnections()` output.

**Next:** HTTP, once PR
#34 is in main and main is merged here: the node asks the host to start a request and polls it
each frame, as MQTT polls its publishes, so a replay records the frame a response lands on.

### 5.1 What it takes to test the whole thing (measured 2026-12-11)

Of the 107 flows LATCH ships (gallery and starters, `data/flow-snippets*.ts`), **3 run natively
today** (4 with mqtt-listener, which needs a live MQTT host to do anything). What blocks the rest is graphics and audio, not network: `main-output` is in 49 of them,
`render-3d`/`scene-3d`/`camera-3d` in 24, `audio-output` in 22, `webcam` in 19. N3 as planned
unblocks about 3 (mqtt-listener, github-stars, llm-poem). In the order above, the native `latch
run` can't play most of LATCH's own flows until N4 and N6, four to six months out.

Two orders:

- **Native first (the plan above; his choice, 2026-12-11).** N3, N4, N6 grow `latch run` until it plays real flows. The
  whole thing is testable only headless, and only once graphics and audio are ported.
- **Editor on the core first** (recommended, not chosen: §8.7). Build N8's `latch-wasm` now and run the editor's
  frames on it: the Rust core does the graph, order, coercion, subflows, overrides and the
  ported nodes, and calls back into TypeScript for every node it doesn't have yet (graphics,
  audio, AI, devices stay as they are). Every flow keeps working from the first day, so the whole
  app is testable on the Rust core; each node then moves from the bridge into Rust with its
  vectors, and N3/N4/N6 grow the headless binary from the same crates. It also ends the two-engine
  period sooner: the TypeScript `ExecutionEngine` stops being the thing to keep in step.

  Its exit test: every shipped flow the test process can host (its nodes run under happy-dom)
  runs on both engines in that process, frame by frame, outputs equal, with the TypeScript
  executors bridged; the flows that need a GPU, camera or sound are checked in Chrome with the
  core switched on, against the same flows on the TypeScript engine.

  What it needs, from reading the code: the core already builds for `wasm32-unknown-unknown`
  (with rustup's toolchain; Homebrew's `rustc` comes first on this machine's `PATH` and has no
  wasm32 std); `Value::Opaque` carries only a constructor name, so it needs a handle into a
  JavaScript-side table to carry a texture or an AudioNode through the core untouched; a clock from
  the host (the open item below); and the N1 items the editor relies on: special outputs
  (`_controlUpdates`), button presses and control writes between frames, deferred results
  (`engine/inbox.ts`).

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

On `rust-rework`: **N3** next (§5, Status), N2's remaining nodes as their decisions land. The
spikes below can run alongside.

### Open items

Carried from the reviews (`docs/agents/AUDIT_2026-12-10_rust-rework.md`, now frozen):
- **The WASM clock:** `SystemClock` reads `SystemTime::now()`, which panics on
  `wasm32-unknown-unknown`. N8 needs a clock from the host; `cargo check` won't catch it.
- **Node errors are strings** (`NodeError(String)`; soft errors are `error`/`_error` outputs, as
  in the TypeScript). Type them when a host needs to tell kinds apart. Load errors are typed.
- **Port types are compared as strings** on every input read (`coerce_to_port_type`). Resolve them
  to an enum when the graph is built, if a profile ever shows it.
- **TypeScript findings, for him.** Fixes for `main` are on their own branches, opened as PRs and
  merged into this branch (the Rust follows the fixed behaviour); he merges them to `main`:
  - **PR #34** (`fix-http-no-block`): HTTP Request stopped the whole flow while it waited.
  - **PR #35** (`fix-osc-messages`): OSC's decoder (`connectivity/shared.ts`) scanned for NULs
    with no bound, so a message with no NUL after the address, no type tags, a string cut short,
    an empty one, or any text frame froze the tab. Also: types it didn't know (the blob `b`,
    `d`, `h`, `t`...) were skipped without moving past their data, so later arguments were
    misread; its DataView had no length; bundles came out as one message named `#bundle`; a
    `null` on Send went out every frame; integers past int32 wrapped.
  - **PR #36** (`fix-saved-wires`): Vue Flow checks every edge it's given against the canvas's
    `isValidConnection` and drops what fails, and `v-model:edges` writes that back, so a saved
    wire the type table refuses (Constant's Number into OSC's or MQTT's Data input) vanished
    within two seconds of the flow opening, though the engine runs it. Second commit: number,
    string and boolean may connect to data.
  - **Receive is a frame late, and that's all.** A Receive has no inputs, so it runs before any
    Send that sends; its `changed` fires the next frame through `receiveLastSeen`, for each new
    value. The same-frame flag machinery is dead code, not a bug users see; reordering the
    engine for one frame isn't worth the risk on `main`.
- **Not done on purpose:** reading documents once through `latch_value::json` instead of
  `serde_json` then a fallback.
- **Category modules are plain `pub mod` lines plus a `NODES` list**, not a macro: cargo-mutants
  finds files by walking `mod` declarations and can't see into a macro, so a macro that declared
  them (`node_files!`, 2026-12-11 morning to evening) hid every node file from mutation testing.
- **An MQTT node subscribed before its connection was removed and added again under the same id**
  (undo, a re-import) hears nothing until its topic or connection changes: the TypeScript keeps
  the old listener, on the old adapter. Editing a connection keeps its adapter, so this is rare;
  recorded as it is.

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
7. ~~**Which order (§5.1): native first, or the editor on the core first?**~~ Native first, the
   order above (his answer, 2026-12-11). I had recommended the editor first.
