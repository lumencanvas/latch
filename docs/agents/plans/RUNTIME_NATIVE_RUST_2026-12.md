# A native runtime track: three.c, bellows and Rust (research, 2026-12-08)

The maintainer's question (2026-12-08), after `RUNTIME_TARGETS_2026-12.md`: what would the runtime
look like if LATCH switched to **three.c** (by monteslu) for 3D, used a **native bellows**, and
moved everything else that can be moved to **Rust**?

This is an alternative track for that plan, not a replacement. Nothing here has been built or
prototyped. The sizes are estimates.

---

## 1. Verified facts (checked 2026-12-08)

### three.c (`github.com/monteslu/three.c`, MIT)

- **What it is:** the three.js **r187** API in C99. It draws with the programs three.js r187
  generates, on WebGPU (Dawn's `webgpu.h` natively, emdawnwebgpu in WebAssembly) and on GLES 3 /
  WebGL2.
- **Where it runs:** natively (EGL, SDL, any GLES 3 context, any `webgpu.h` device), so headless
  rendering works with no browser. It also runs as WebAssembly carts for wasmcart, on wasmcart's
  Node host, wasmcart-native and Chromium.
- **Names follow three.js:** `new THREE.Mesh(geo, mat)` is `t3_mesh_new(geo, mat)`. Ownership is
  reference counting.
- **Coverage:** wide.
  - Lights with shadows; materials through Physical (clearcoat, sheen, transmission and so on);
    PMREM and environment maps; every r187 tone mapping.
  - Instanced, Batched and Skinned meshes; morph targets; render targets.
  - Sprite, Points, Line, Raycaster, AnimationMixer, a glTF 2.0 loader.
  - Box2D v3 and Box3D bridges.
  - Embedder hooks for drawing into the host's framebuffer or WebGPU encoder.
- **Not covered (from its README):**
  - wireframe, premultipliedAlpha, dithering, mirrored repeat;
  - an equirectangular background without blurriness;
  - **TSL written at run time.** Custom shading is TSL captured offline into program tables.
- **The escape hatch:** built with `T3_BUILDER=1`, it embeds three.js in QuickJS and builds a
  missing program state on first use. A draw no table covers is skipped and reported.
- **Not mentioned in the README:** ShaderMaterial or raw GLSL. Read the source before relying
  either way.
- **Parity:**
  - WebGPU: 48 of 48 scenes match three.js r187.
  - GLES: 40 match; 6 differ, which its README explains as 1 three.js defect plus edge-pixel ties.
- **Performance at 720p:** three.c's GLES backend against three.js r187 on WebGL2 (a Radeon
  RX 7600).

  | Scene | three.c GLES | three.js r187 WebGL2 |
  |---|---:|---:|
  | heavy | 0.17 ms | 7.2 ms |
  | mixed | 0.10 ms | 1.95 ms |
  | Suzanne | about the same | about the same |
- **Versions track three.js:** `0.187.N`. A new three.js release starts a new series. LATCH is on
  three r187 today, so they line up.

### bellows

- **What was found:**
  - TypeScript `bellowsjs`;
  - C++17 header-only `bellows-embedded`, measured on an ESP32-S3;
  - `bellows-wasm` 0.3.0: every engine and effect, plus the kernel, compiled to WebAssembly from
    the C++. It's a bellowsjs plugin with parity tests.
- **No Rust implementation was found:** not in the local checkout
  (`~/Projects/ossuary-projects/bellowsjs`, `main` at 88f19f3), its remote branches, or the
  `virgilvox` GitHub repos.
- **Open question for the maintainer:** where is the Rust bellows? If it doesn't exist, Rust calls
  the C++ core through FFI and the design below is unchanged.

### How much LATCH leans on each library (`src/renderer`, non-test files, 2026-12-08)

| Library | Files |
|---|---:|
| `three` (importers) | 38 |
| `ShaderMaterial` / `RawShaderMaterial` | 6 (includes the user-GLSL shader nodes) |
| postprocessing / EffectComposer | 1 |
| 2D canvas `getContext('2d')` | 51 |
| Tone.js | 47 |
| bellows | 36 |

The node classes from the runtime classifier are 149 pure, 91 graphics, 52 audio, 46 AI,
36 devices, 14 network, 8 storage and 10 UI-only (`RUNTIME_TARGETS_2026-12.md` §1).

### Already Rust in the family

- The CLASP router and `clasp-cli` (`cargo install clasp-cli`).
- The maintainer also has Rust services: lvqr (QUIC video relay), freshblu (an IoT messaging
  platform), satchel and ward. They're relevant as prior art for the hosting side.

---

## 2. What changes in the runtime design

The main change is that **a native host no longer needs a browser.**
- In `RUNTIME_TARGETS_2026-12.md`, server-side visuals go through headless Chrome (R3), because
  there's no faithful three.js outside a browser.
- three.c on EGL or Dawn gives three.js r187's pixels natively.
- A native bellows gives synthesis without Web Audio.
- The 36 device nodes map onto native crates.

## 3. The layout

1. **`latch-core` (Rust):**
   - graph, topological scheduler, the frame and event clocks, type conversion, the control tree
     (`/latch/<flow>/<node>/<control>`), CLASP natively;
   - one crate built three ways:
     - **native:** a small single-file binary for a Pi, a server or a container;
     - **WebAssembly for serverless:** event-clock flows fit easily under Workers' 128 MB;
     - **WebAssembly in the browser:** later, the editor could run the same engine a deployment
       runs.
2. **Node executors in Rust, over C and C++ libraries:**
   - **Pure (149):** ports checked against each node's existing `node.test.ts` cases as
     reference outputs. Run both versions on the same cases.
   - **Graphics (91):** three.c through generated bindings (`bindgen`). three.c keeps three.js's
     names, so ports are close to transliteration. A side effect: the "three WebGL contexts, a
     texture doesn't carry across" bug class (memory `latch-webgl-contexts`) goes away. One
     renderer owns one GPU device, and textures are handles in it.
   - **2D canvas (51 files):** needs a native 2D renderer: tiny-skia (CPU) or Vello (GPU).
   - **Audio (52):** bellows natively. Tone.js has no native counterpart.
   - **Devices (36):**
     - serial: `serialport`
     - MIDI: `midir`
     - BLE: `btleplug`
     - HID: `hidapi`
     - camera: `nokhwa`, or ffmpeg/V4L2

     This *is* R4's host-services layer, written natively once.
   - **AI (46):**
     - ONNX Runtime from Rust (`ort`) covers most Transformers.js models, with `tokenizers` for
       text.
     - **MediaPipe is the hole.** Its core is C++ but hard to build. The practical route is ONNX
       versions of the same models.
3. **The editor stays Vue and TypeScript.** Node UIs, the Control Panel and the canvas don't
   change in kind. The editor becomes a client of the core.
4. **Code nodes run in QuickJS embedded in the Rust host.** That's a real sandbox with memory and
   time limits. It answers decision 4 of the targets plan ("sandboxed by default").
5. **New targets this opens:**
   - **Microcontroller:** audio and control flows through bellows-embedded. No graphics.
   - **wasmcart:** three.c already runs as a cart on wasmcart's Node, native and browser hosts.
     A flow exported as a cart is a ready-made portable format, and HOPPER runs carts. Worth a
     spike.
   - **A C ABI:** embed LATCH in other apps (native tools, game engines), not just web
     platforms.

## 4. What it costs

| Area | Size | Main risk |
|---|---|---|
| `latch-core`, the CLASP control tree, 149 pure nodes | ~6–10 weeks | Small; today's tests specify the behaviour |
| Graphics on three.c (91 nodes) | L–XL | User GLSL and TSL, and the missing features above. Keep a raw wgpu/GL path beside three.c for shader nodes, or use `T3_BUILDER` |
| 2D canvas (51 files) | L | A second renderer to keep matching the browser |
| Audio | **XL** | **Tone.js is the bigger dependency (47 files against 36).** Bellows-only reverses the standing call "keep Tone.js, it's architectural" (memory `bellows-latch-intent`) |
| AI | L | MediaPipe |
| Node authoring | — | Two languages; the one-file `node.ts` rule breaks. Keep definitions as data, executors in Rust, and a TypeScript escape hatch |
| Dependencies | — | three.c is an external, one-maintainer library that tracks one three.js release per series |

**Full rewrite, everything native:** roughly 9–15 months for one person.

## 5. Recommendation: a hybrid, native as a target

- **Don't rewrite the editor's engine first.** Add the Rust runtime as a **target** in
  `RUNTIME_TARGETS_2026-12.md`.
- **R0 gains a flag:** each node gets "has a native executor" alongside its capabilities.
- **The planner (R5) places nodes by that flag:** native nodes run in Rust; the rest go to
  `chrome-host` or the client. A flow goes fully native as its nodes are ported.
- **Parity tests:** each node's cases run against both executors, so the two can't drift.
- **The editor decision comes later:** once native coverage is high, decide whether the editor
  switches to the WebAssembly core.

**Roughly 3 months gets you:**
- `latch run` as a small native binary;
- API, IoT and device flows natively;
- server-side 3D on three.c for the nodes it covers.

Nothing in the editor breaks along the way.

## 6. Open questions

1. Where is the Rust bellows, if it exists?
2. Is moving off Tone.js on the table? It's the largest single cost.
3. Does three.c take raw GLSL (ShaderMaterial)? Check its source, or ask monteslu.
4. Should the wasmcart format be a LATCH export target? It needs a spike.
5. Does R1 stay a TypeScript extraction, with native added beside it? Or does `latch-core` in
   Rust become R1?

## 7. Spikes that would answer them cheaply

Each is S and leaves nothing in the app.
1. **three.c from Rust:** `bindgen` over `three.h`; render one of LATCH's 3D example scenes
   headless on EGL; compare it with the browser's frame.
2. **Shader nodes on three.c:** take the GLSL from LATCH's Shader node; check whether three.c
   can draw it, or what a raw pass beside it would need.
3. **A pure-node port:** five nodes in Rust, driven by their `node.test.ts` cases exported as
   JSON vectors, to measure how mechanical porting is.
4. **bellows native:** play one LATCH bellows patch from Rust through the C++ core (cpal for
   output).
5. **A cart:** a three-node flow packaged as a wasmcart, run on its Node host.
