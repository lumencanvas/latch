# Node and feature parity plan: what TouchDesigner, Max, Pd and Node-RED have that LATCH doesn't (2026-11-29, rev. 2)

> **Order and status now live in `ROADMAP_2026-12.md`** (2026-11-30). §5 stays the design reference for each node item; §7 and §11 are no longer updated.

Status: **rev. 2, audited. In progress on branch `node-parity`: Phase 0 done (2026-11-29) except E11–E13, moved to Phases 2–4 as allowed; Phase 1 done (1.1–1.5). See §11.** §9 lists the decisions with recommended defaults; build to the defaults unless the maintainer says otherwise.

Goal: close the useful gaps between LATCH and TouchDesigner, Max/MSP, Pure Data and Node-RED,
using our own libraries first (bellows, `@hackbuild/*`, CLASP, CONDUYT) and proven open-source
libraries second, without making LATCH harder to read, maintain or use.

**What changed in rev. 2.** An independent review of rev. 1 against the code found 39 issues,
3 of them blockers, and I checked the external facts myself (three.js migration notes, CLASP
bridge source, Electron CSP, bellows and `@hackbuild/*` APIs). Every confirmed issue is fixed
below. The biggest changes:

1. **A live bug comes first:** deleted shader and effect nodes leak their GPU render targets today (E0). Feedback and frame delay would make it far worse.
2. **Output windows, Perform mode and recording share one engine-owned output surface (E9).** The engine keeps running while one is active (E10). Rev. 1 would have frozen or stuttered.
3. **Permission-gated features use synchronous node actions (E5),** not trigger buttons. Browsers require the call inside the user's click.
4. **Presets and MIDI bindings:**
   - Exposed controls move into the flow file first (E4).
   - Live changes go through a runtime override layer (E12), not the store.
   - No file-format version bump.
5. **Fewer new nodes, more extended ones:** `random`, `counter`, `audio-player`, `audio-analyzer`, `select`, the shader presets, and the bellows voices' mouth outputs.
6. **Model jobs follow the approved AI plan:** the hub runs inside `ai.worker.ts`, with LATCH's own bundled runtimes injected and no CDN loads.

---

## 0. How this was checked

- **Competitor inventories** came from primary sources, fetched 2026-11-29:
  - TouchDesigner: all 668 operators in build 2025.33230 (149 TOP, 171 CHOP, 113 SOP, 104 POP, 75 DAT, 43 COMP, 13 MAT), plus the 160 Palette pages, from docs.derivative.ca and its MediaWiki API.
  - Max 9.1: the 1,818-entry reference sitemap.
  - Pure Data 0.57: `help-intro.pd`, plus the ELSE, cyclone, Gem, iemlib and zexy repos.
  - Node-RED 4.1/5.0: `@node-red/nodes/core`, plus flows.nodered.org rankings.
- **LATCH's side** was read in code:
  - Node ports and controls.
  - Each proposed id checked for collisions (none).
  - Each "missing" claim confirmed by search.
  - The rev. 1 review cited file:line evidence for every finding, and I re-checked the blockers.
- **External checks:**
  - three.js Migration Guide entries for 184→188.
  - CLASP `crates/clasp-bridge/src/{artnet,sacn,dmx}.rs`.
  - `src/main/protocol.ts` (CSP) and `src/main/security.ts`.
  - bellows `.d.ts` files.
  - `@hackbuild/*` READMEs and sources (local clones, all current with origin).
  - npm metadata (version, licence, last publish, peers) for every library named.

## 1. Where LATCH stands

### Already covered

These are covered; extend rather than duplicate. LATCH has 280 nodes.

- **Basics:** math, logic, strings, arrays and objects.
- **Timing and music theory:** metronome, euclidean, arpeggiator, chords and scales, L-system, cellular rhythm.
- **Audio:** the bellows instruments and FX, granular, soundfont, singer, workstation, `audio-player`.
- **Computer vision:** OpenCV nodes, blob track, optical flow.
- **AI:** MediaPipe face, hand, pose, gesture and segmentation; YOLO; SAM; depth; captioning; LLM; speech in and out; vector memory.
- **Connectivity:** CLASP, BLE devices, MQTT, WebSocket, HTTP, serial, MIDI notes and CC.
- **Inputs:** gamepad and key input.
- **Basic 3D.**
- **Shader presets that already exist** (`shader/node.ts:28-60`): `gradient`, `noise`, `voronoi`, `circles`, `edge-detect`, `vignette`, `halftone`, `watercolor`.
- **Control nodes that already cover planned items:**
  - `select` takes any-typed a–d plus an index.
  - `color-ramp` has the palettes.
  - `slew-limiter` has separate rise and fall, so it doubles as peak hold.
  - `counter` has step, min, max and wrap.
  - `interval` fires every N seconds.

### Confirmed gaps

- **Visuals:** no previous-frame (feedback) or frame-delay texture. No crop, tile, mirror, levels, luma key, LUT, lens, emboss or glow effects. `blend` has 5 modes.
- **Capture:** **no MediaRecorder anywhere in `src`.** `AudioBufferService` uses a ScriptProcessor. No recording of video, audio or frames.
- **Output:** `requestFullscreen` appears nowhere. No output windows, no perform mode, no projection mapping.
- **Inputs:** no mouse, touch, pen, phone-motion, screen-capture, clock or location nodes.
- **State:** no presets, scenes or persistent store.
- **MIDI:** `midi-input` outputs only `note`, `velocity`, `noteOn`, `cc`, `ccValue`. No MIDI files, no MIDI learn.
- **Audio:** no looper, mixer, 3D panner, noise source, SFZ, LUFS, key detection, timbre features, pattern language or per-sample code.
- **Data:** no CSV, XML or YAML; no split, join or batch; no file open or save; no time-of-day scheduler; no error-catching node.
- **3D:** glTF animations dropped (`ThreeRenderer.loadGLTF` returns the scene only). No post FX, HDRI, tone mapping, particles, physics engine, text, lines, picking, splats or point clouds.
- **Platform:**
  - Subflows don't execute (`ExecutionEngine.ts:14`). The current delta is `SUBFLOW_RUNTIME_2026-11.md`.
  - No timeline, no replicator.

### Bugs and constraints found while checking

These shape the plan.

1. **Render-target leak (live bug).**
   - Shader and effect render targets are keyed `${nodeId}_${w}_${h}` (`ThreeShaderRenderer.ts:810`).
   - `gcVisualState` frees targets only for ids in `nodeTextures` (`registry/visual/shared.ts:316-322`), which only the webcam writes. `disposeVisualNode` has no callers.
   - So every deleted shader or effect node keeps its full-resolution target until reload.
2. **The engine pauses when the page is hidden** (`ExecutionEngine.ts:936-944`). In Electron, covered windows also stop animation frames (seen this session). No `backgroundThrottling` setting exists in `src/main`.
3. **No stable full-quality output canvas.**
   - Main Output's preview reads back at most 30 fps (`ThreeShaderRenderer.ts:98`, `:733-736`) and is capped at 1280×720 (`MainOutputNode.vue:25`).
   - It unmounts when scrolled off-canvas (`EditorView.vue:1143` `only-render-visible-elements`).
   - The Control Panel duplicates the draw loop (`ControlPanelView.vue:621-636`).
4. **Electron denies every app-origin popup** (`security.ts:72-75`). `ALLOWED_REQUESTS` (`:85-95`) lacks `display-capture`, `geolocation`, `window-management` and file-system access. `deviceChooser.ts` handles only Bluetooth and serial, not HID.
5. **"Native" desktop capabilities are flags, not code.** `udp`, `dmx`, `filesystem` and `nativeClaspRouter` equal `electron` (`platform.ts:97-103`). Nothing in `src/main` runs a router or bridge or uses UDP. The preload exposes only dialogs and asset-folder I/O.
6. **Exposed controls and Control Panel layouts live in global localStorage** (`stores/ui.ts:50-52`), not in the flow file. The `bindable` control flag exists but is unused (`stores/nodes.ts:152`).
7. **The Control Panel renders whole-node tiles from a per-type `v-if` chain** (`ControlPanelView.vue:880-1123`), alongside the allow-list at `:49-50`. Any control can already be exposed and renders generically.
8. **`iMouse` is never fed.** `setMouse()` has no callers. `render()` also writes `(x, y, down, 0)`, which isn't Shadertoy's format.
9. **`docs/nodes/*.md` was hand-maintained and stale** (fixed by E6): 142 of 280 nodes had an entry, the CLASP, Devices and OpenCV categories had no page, and the README said 208 nodes.
10. **`meyda` is a dependency nothing imports.**
11. **Effect presets support only float and vec3 uniforms, single pass, with a source required** (`runImageFx`, `ShaderPresets.ts:19-27`). `ShaderPresets.ts` is 1,101 lines.
12. **Third-party notices were incomplete** (fixed by E14): only bellows-voice's extra notices shipped (`public/THIRD_PARTY_NOTICES.md`), although Apache-2.0 code is bundled (transformers.js, MediaPipe tasks, WebLLM, Dexie, the WebMCP polyfill, and the vendored OpenCV.js). onnxruntime-web is MIT, not Apache.
13. **bellowsjs is lazy-loaded** (`import('bellowsjs')` in `bellowsManager.ts:168`). A `node.ts` that value-imports it would pull its DSP into the boot bundle.
14. **CLASP bridge facts:**

    | Protocol | Address (source) | Values | Notes |
    |---|---|---|---|
    | Art-Net | `/artnet/{u}/{c}` (channel 1–512) | integers 0–255; floats are read as **0** (`as_i64`) | Every set sends a full 512-channel packet (`artnet.rs:220-247`). The docs say `/artnet/universe/0/channel/1`, which is wrong. |
    | sACN | `/sacn/{u}/{c}` | Int, or Float × 255 | Defaults to receive-only, and each universe must be configured. |
    | USB DMX | `/dmx/{u}/{c}` | integers | Output-only, one configured universe. |

---

## 2. How we build it: principles that keep this readable and maintainable

### 2.1 Layers and where code goes

```
registry/<category>/<id>/node.ts   definition + a thin executor (read ctx → call a service → return outputs)
        │                           only type imports of stores/engine/registry; anything that can reach a
        │                           store at load time is imported lazily with import() (the hygiene guard
        │                           checks direct imports only, so this is a rule we keep by review)
        ▼
services/<domain>/<thing>.ts       library and browser-API code; one adapter module per library; heavy or
                                    lazily-loaded libraries (bellowsjs, three.quarks, Rapier, Spark, papaparse,
                                    @hackbuild/*) come in only through import() inside the adapter
stores/<thing>.ts                  UI and persisted state (presets, exposed controls, bindings, windows);
                                    services that need a store import it lazily
components/…                       presentation; the `ui` schema first, a `component` only when needed
```

**Rules:**

- **One adapter per library.** Executors call adapter functions, never the library, so an upgrade touches one file.
- **State lives in `defineNodeState` with a `dispose`.** Two classes of resource survive Stop on purpose:
  - Output windows are owned by `services/output`. They close when their node is deleted, not on Stop, because reopening needs a new click.
  - Recorders finalise and save on Stop, never discard.
- **Async work goes behind `deferred: true` or a worker.** Model jobs use the existing `ai.worker.ts`, per the approved `AI_MODELS_PLAN_2026-11.md` §116/§306. No new AI worker.
- **Capabilities are declared.** Every new browser feature gets a `PlatformCapabilities` key and a reason, and **an Electron implementation or an honest `false` in Electron**.
- **No runtime CDN loads for new code.**
  - Bundle wasm and runtimes through Vite.
  - `@hackbuild/devices` gets LATCH's own runtimes injected: `ortProvider({ runtime: () => import('onnxruntime-web') })`, `tjsProvider({ runtime: () => import('@huggingface/transformers') })`.
  - Otherwise it loads onnxruntime 1.27 from jsDelivr with an unhashed esm.sh fallback. That conflicts with LATCH's 1.31 and is blocked by the Electron CSP (`protocol.ts:98`).
  - `connect-src` already allows https; only script sources would need path-scoped entries plus `csp-sync.test.ts` updates.
- **Texture inputs and outputs use the existing helpers:**
  - New 2D texture consumers use `resolveEffectSource` (`registry/visual/shared.ts`); video textures sample black otherwise.
  - New 3D consumers use `convertToThreeTexture` (`registry/3d/shared.ts`) to cross WebGL contexts.

### 2.2 Families, files and names

- **One folder per effect node,** matching the eight existing `image-fx-*` folders. Each `node.ts` stays ~30 lines (see `image-fx-rgb-shift`).
- **The GLSL lives in `services/visual/fx/<name>.ts`.** E8 extends the preset schema, and `getPresetById` finds both these files and `ShaderPresets.ts`.
- **Ids are kebab-case, opaque and permanent.**
  - Effects use `image-fx-*`, and their display names keep the existing " FX" suffix.
  - Otherwise the id says what the node is; no forced suffix scheme.
  - Display names must be unique in the palette: `audio-noise` is "Noise (audio)" beside the math `noise` node.
- **Size budget:** split a `node.ts` over ~250 lines or a service over ~400 by concept.
- **Comments say why, not what.** One concept per file. No metaprogramming beyond `defineNodes` factories.

### 2.3 Node UX rules: easy to understand, still flexible

1. **Plain names.** One-sentence `description`. `info.overview` written for a beginner, with 2–4 tips and `pairsWith`.
2. **Searchable by the words people know.**
   - `tags` include the other tools' names: `feedback top`, `jit.record`, `groove~`, `coll`, `inject`.
   - Search indexes name, description and tags (`NodeExplorer.vue:67`).
3. **Works on drop.** The defaults give a visible or audible result with only the main input wired.
4. **Few controls up front.**
   - About 6 primary controls visible. Modes reveal their own controls with `when`.
   - Rare settings sit behind an "Advanced" toggle.
   - Applies to nodes that grow: `midi-input` gets a Messages select, and `camera-3d`'s new modes are `when`-gated.
5. **Units and ranges on every number.** "Delay (s)", "Size (px)", "Rate (×)".
6. **Numeric controls can be wired.** A matching input id overrides the knob (`ctx.num`).
7. **Predictable ports.**
   - Main input and main output first.
   - Triggers emit `TRIGGER`; states are booleans.
   - Port ids don't clash with a different meaning of the same word elsewhere ("clock" means one thing per node).
8. **Honest states.**
   - Errors say what to do.
   - Missing capabilities come from `requires`.
   - Model nodes use `models:`.
9. **Permissions start from a click, through node actions (E5).** The browser call runs inside the click handler, and works while the flow is stopped.
10. **Accessible.**
    - Keyboard-operable widgets, a visible focus ring, labels.
    - No mouse-only divs or `display:none` switches; no scoped `:focus{outline:none}`.
    - Interactive surfaces on nodes get `nodrag nopan`.
    - CSS uses only tokens that exist in `tokens.css`.
11. **One obvious place.** Extend the node or surface people already use before adding a node. Rev. 2 applies this to `random`, `counter`, `audio-player`, `audio-analyzer`, `select`, the shader presets, Main Output and render-3d.

### 2.4 Definition of done (every item)

- [ ] Scaffolded with `npm run new-node` (when new).
- [ ] Definition complete:
  - Name, description, icon, tags with competitor names, info, tips, `pairsWith`.
  - Every control has a default, range and description.
  - `requires` / `models` / `connections` declared.
- [ ] Executor is thin; library code is in an adapter.
- [ ] State is in `defineNodeState` with `dispose`, and the delete-node path is tested (no leaked GPU targets, streams or workers).
- [ ] `PURE_NODE_TYPES` updated if the node is pure (`pure-set-parity.test.ts`).
- [ ] Texture helpers used (§2.1).
- [ ] Tests:
  - Co-located `node.test.ts` (`runNode`/`runFrames`).
  - Service tests with injected browser objects.
  - Guards green: registry, integrity, import hygiene, starter-flows drift.
- [ ] `npm run typecheck`, `npm run lint` and `npm run test:unit` pass.
- [ ] Used in an example flow.
- [ ] Checked in a Claude in Chrome tab: drop, wire, play, stop, delete.
- [ ] Docs regenerated (E6). One CHANGELOG line.

---

## 3. Enablers: framework work, in order

| # | What | Why and where | Effort |
|---|---|---|---|
| **E0** ✅ | **Fixed the render-target leak (done).** `ThreeShaderRenderer.gcRenderTargets(isOwned)` frees targets whose render id (a node id, or its own pass like `${id}_h`) has no live node; `gcVisualState` calls it through `peekThreeShaderRenderer()`, so GC never creates a WebGL context, with `shaderCacheKeyOwned` for underscore-safe ownership. Freed on delete, not on Stop (live outputs keep their last frame). Tests in `tests/unit/registry/visual-effects-fixes.test.ts`; verified in Chrome: 3 targets → 2 after deleting one shader, the others kept. | §1 bug 1. Live today; feedback and frame delay depend on it. `registry/visual/shared.ts`, `ThreeShaderRenderer.ts`. | S |
| E1 ✅ | **three.js 0.184 → 0.187 (done).** `three` and `@types/three` at ^0.187.0; typecheck needed no changes. The TSL modules are validation-only prototypes and their tests pass; the guard test now pins the 0.186.1–<0.188 window. Chrome smoke on r187, no errors in any: shader and effect examples (Animated Shader, Spinning Kaleidoscope, Pop Halftone, Signal Decay, Ink Mandala, Liquid Chrome, Touch the Light) and 3D examples (Spinning 3D Torus, Build a 3D Scene, Warp Tunnel, Frutiger Aero, Comet Dodge), each output checked for content and the kaleidoscope, warp tunnel, 3D scene and Frutiger Aero looked at. Frutiger Aero ran at 32–41 fps (no r184 baseline measured); the rest at ~60. Seed Band and Sound City skipped (they play audio aloud). | Needed by every `@hackbuild/motion` package (`three >= 0.186.1`); `@hackbuild/cameras` and `postprocessing` need `< 0.188`. Visual smoke of the 3D and shader examples. | S–M |
| E2 ✅ | **Upgraded `@hackbuild/models` 0.1.1 → 0.2.3, `weights` → 0.1.3, `ai-env` → 0.1.2; removed `meyda` (done).** No API changes touched LATCH; typecheck and all unit tests pass; in Chrome the probe, weight store and fit labels work and a cached depth model ran through `ai.worker.ts`. The upstream pins below only matter once `lipsync`, `speak` or `vision` are installed (Phases 6–7); use an npm `overrides` entry then (§9.5). Upstream in hackbuild (yours): `lipsync` and `speak` pin `bellowsjs` at exactly `0.5.0`, so make it `^0.5.0`; `vision`'s `@virgilvox/hackbuild-ui` peer becomes optional. | Current versions for Phase 7. The model-inventory and select-fit tests cover the upgrade. | S |
| E3 ✅ | **Capabilities (done).** Keys `deviceMotion` (API plus a phone, tablet or touch device), `screenCapture`, `windowManagement`, `webHid`, `webXr`, `fileSystemAccess`, `mediaRecorder`, `wakeLock`, `geolocation`, each with a reason and suggestion and a matching `requires:` id (custom nodes may declare them too). **Electron:** `window-management` and `display-capture` allowed for the app origin; a HID chooser (`select-hid-device`, cancel with no argument); a screen chooser (decision 8) through `setDisplayMediaRequestHandler`: our own top-level frame, during a click, gets a list of screens and windows with thumbnails over the existing chooser IPC and shares only the one picked, system audio on Windows only. Reported false in Electron: geolocation (needs a macOS usage string and a Google key elsewhere), wake lock (no Electron permission), file-system access (until Phase 4 grants `fileSystem`), WebXR (unsupported), motion (no sensors). Checked in the real desktop app over CDP: window-management granted, HID chooser lists and cancels, screen chooser shares LATCH's own window (live 2880×1800 track), no-click request refused. | §1 bug 4. `utils/platform.ts`, `src/main/security.ts`, `src/main/deviceChooser.ts`. | M |
| E4 ✅ | **Control Panel (done).** (a) Each flow carries `controlPanel: { exposed, layout }` (FlowState, `PersistedFlow`, the `.latch` flow section, sanitized on import). The ui store keeps its working set and every write goes into the flow that holds the node (`persistControlPanel`); load and newly added flows (import, duplicate) rebuild it (`syncControlPanelFromFlows`). The old localStorage entries are merged once at startup; the import touches many flows and autosave only fires on the active one, so startup saves every dirty flow and marks the import done only after that save. The old keys are left for older builds; control panel groups stay global. Verified on the maintainer's data: 28 of 29 old tiles (one for a deleted node) saved into 7 flows, positions identical after reload. (b) `NodeDefinition.performance: { ui?, size? }`: a declaring node appears in the Control Panel automatically, rendered by NodeView from `performance.ui` or generically with ControlRenderer. Constant moved off the allow-list and `v-if` chain as the first; the rest move over time. | §1 bugs 6 and 7. Presets, scenes, bindings and OSC exposure all need (a). | M |
| E5 ✅ | **Widgets and node actions (done).** `NodeSpec.actions` (additive) registers into `engine/nodeActions.ts` at registry assembly, kept off the definition so definitions stay serializable; `runNodeAction` calls the action synchronously in the `button` widget's click (busy state, error shown as an alert). `gradient` (`GradientEditor`: colour inputs, add/remove, preview) and `curve` (`CurveEditor`: drag, click to add, double-click or Delete to remove, arrows to move; `utils/curve.ts` `evaluateCurve`) render as widgets and as controls in `ControlRenderer`, so E8's `color[]` controls show. `image` shows a texture output (`TexturePreview` gained `portId`) or an `https:`/`data:`/`blob:` URL from a control. Custom nodes still can't use these (no actions there). A guard test checks every `button` binds to a declared action. Chrome, with a temporary in-page node: the action ran inside a real click with `userActivation.isActive` true while stopped; the curve drag saved. | §2.3 rule 9. A trigger-bound button is only seen on the next frame, outside the click, and never while stopped. | M |
| E6 ✅ | **Generated node reference (done).** `src/renderer/utils/nodeDocs.ts` renders each category page's node sections and the README catalog from the definitions, between markers, keeping each file's hand-written intro and closing sections. Per-node notes a definition can't express live in `<!-- notes: <id> -->` blocks and are kept (the old "Implementation" sections were carried over, following nodes that changed category). `tests/unit/docs/nodeDocs.test.ts` fails when a page is stale; `npm run docs:nodes` runs it with `-u` to rewrite them. | §1 bug 9. | S |
| E7 ✅ | **Pointer service and `iMouse` (done).** `services/input/pointer.ts` keeps one normalised pointer (0–1, origin bottom left) over registered output surfaces: Main Output's preview (now `nodrag nopan`, `touch-action: none`) and the Control Panel's output tile; output windows register later. `ThreeShaderRenderer` writes `iMouse`/`u_mouse` per render in that node's own pixels, Shadertoy's format (`xy` drag position, `\|zw\|` press position, `z` > 0 while held, `w` > 0 on the press frame only); the press frame is latched once per engine frame in `setTime`, so executors are unchanged. The state also carries hover position, buttons, pressure and pointer type for the 1.3 Mouse & Touch node. Example: Touch the Light. | §1 bug 8. | S–M |
| E8 ✅ | **Effect preset schema (done).** `UniformDefinition` gains `select` (the control stores the option key; the shader gets its index as an int), `bool`, and `color[]` (`vec3 name[count]` + `int name_count`); `ShaderPreset` gains `generator` (no source; renders at the node's `width`/`height` controls) and `passes` (each reads the previous pass as iChannel0 and the source as iChannel1, with a `scale`; `fragmentCode` is the final pass). Value marshalling is in `services/visual/fxUniforms.ts`; `runImageFx` takes a preset id or object and renders passes as `${id}_p<n>` (freed by E0's prefix rule). `services/visual/fx/index.ts` globs one file per effect into `getPresetById`; its first files arrive with 1.2. `color[]` maps to the `gradient` control, which renders once E5 lands. Verified in Chrome with inline presets: select/bool/color[] values, a 3-pass chain with a half-scale pass, targets freed. | §1 bug 11. | M |
| E9 ✅ | **Output surface service (done).** `services/output/surface.ts` keeps one full-resolution canvas per Main Output node, filled each engine frame by the executor through `ThreeShaderRenderer.blitToCanvas` (DOM sources drawn directly; render targets drawn into the renderer's canvas with a raw premultiplied blit and copied with `drawImage`; the canvas only grows and a viewport picks the area). Main Output's preview and the Control Panel tile subscribe and draw a scaled 2D copy, so both read-back loops are gone; a preview that remounts shows the last frame. Surfaces survive Stop and are freed by a `defineLifecycle` GC when their node is deleted (the engine runs GC on graph changes while running, or at the next Play, like all node state). Chrome: 512² surface at 60 updates/s, no Main Output read-backs, remount while stopped shows the last frame, Control Panel tile animates, delete frees it. Node thumbnails (`renderToCanvas`) still read back at 30 fps; out of scope. | §1 bug 3. Removes the duplicate draw loop. | M |
| E10 ✅ | **Frame driver (done).** `engine.keepAwake(reason)` returns a release; while any hold is active a hidden page keeps running, driven by a blob-worker clock (`engine/hiddenTicker.ts`; worker timers aren't throttled like main-thread ones) at the target fps or 60, and pauses as before otherwise. `engine.tick()` lets a visible output window's animation frame drive frames while the editor is hidden (the worker clock stands down while it does); a frame-in-flight guard keeps drivers from overlapping. Holders: output windows, recorders, schedules (later phases), and a per-flow **Keep running when hidden** flag (decision 9) in the status bar, saved in the flow and the `.latch` file. The main Electron window keeps default throttling: measured over CDP, a hidden desktop window with a hold ran 58.8 fps for 45 s with no App Nap slowdown, and 0 fps without one. Output windows set `backgroundThrottling: false` in 2.2. | §1 bug 2. `ExecutionEngine.ts:889-944`. | M |
| E11 | **Audio tap.** `services/audio/tap.ts`: an AudioWorklet that delivers gap-free sample blocks (a ring buffer on a SharedArrayBuffer; the app is cross-origin isolated). | bellows analysers (`OnsetDetector`, `LoudnessMeter`, `ChromaAnalyzer`) need contiguous `push()` blocks. `AnalyserNode` snapshots overlap and skip. | M |
|  | **E11 done (2026-11-29)** with 3.4. Code differs from plan: blocks are transferred over the worklet's port (in order, so gap-free) instead of a SharedArrayBuffer ring; that needs no cross-origin isolation, and a queue capped at 4 s drops the oldest blocks if nobody drains. `ensureTapped`/`disposeTapSlot` give a node a tap + its analyser in one `defineNodeState` slot. |  |  |
| E12 ✅ | **Runtime override layer (done, with 2.3).** `engine/overrides.ts` (`setOverride`/`clearOverride`, dropped for deleted nodes); the engine merges a node's overrides into its controls and its pure-node change snapshot, and `ctx.num/bool/str/trig/level` rank override → input → control. Was: Scene morphs, MIDI CC and recorded control motion write to an override map the executors read (`ctx` resolves override → input → control). The store is written only on release or commit. | Writing `updateNodeData` every frame churns reactivity, autosave and undo (`flows.ts:556`). | M |
| E13 | **Engine error events.** A hook that fires when a node's error appears or changes, on a reserved channel, not `MessageBus`'s user names. | `MessageBus.send` drops repeated equal values, and soft `_error`s are re-reported every frame. | S |
| E14 ✅ | **Third-party notices (done).** `scripts/thirdPartyLicenses.ts` runs `rollup-plugin-license` in the main build and in each worker build (Vite builds workers separately) and writes one `THIRD_PARTY_LICENSES.txt` into the web and Electron renderer outputs: licence and NOTICE texts for every bundled package, the standard text where a package ships none (MediaPipe, onnxruntime, `@clasp-to/core`), plus OpenCV.js and bellows-voice's notices. The build fails if a package's only licence is copyleft or non-commercial. Shown in place under Settings → About (the desktop app blocks app-origin popups); Settings had no entry point, so Help links to it. | §1 bug 12. Later Apache-2.0 (Rapier, browser-fs-access) and BSD-2 (suncalc) additions are picked up automatically. | S |

---

## 4. Library decisions

Our own libraries first, then a maintained open-source library, then write it ourselves.
Licences must be compatible with LATCH's MIT licence.

| Need | Use | Licence, last publish | Why | Rejected |
|---|---|---|---|---|
| Recording | **`@hackbuild/media`** (MediaRecorder with a webm/mp4 ladder) + **`fflate`** for zipped frame sequences | MIT, 2 kB / MIT, 2026-07 | Ours; tiny. | `mediabunny` (MPL-2.0): later, for frame-exact offline export. |
| WAV, MIDI files, SFZ, time-stretch, key, onsets, LUFS, chroma, MFCC, MPE, step patterns | **`bellowsjs`**, lazy through adapters | MIT | Ours. Exports all of these; LATCH uses none of them yet. | `@tonejs/midi` (2022). `@strudel/*` (**AGPL-3.0**). |
| Note Pattern text syntax | **Write a small parser** (a subset of Tidal mini-notation: sequences, `[ ]` groups, `~` rests, `*n`, `/n`, `<a b>` alternation, `?`) compiling to bellows `seq`/`stack`/`fast`/`slow`/`sometimes` | — | bellows has the combinators but no parser; Strudel's is AGPL. About 200 lines plus tests. | — |
| Markov | **The existing `Markov` class** in `services/audio/workstation/composer.ts`, moved to `utils/markov.ts` | — | Already in LATCH, synchronous, no lazy load. | bellows `Markov` (it would force the lazy chunk). |
| Mixer, 3D panner, noise, sample player | **Tone.js** (the audio port type) | MIT | `Tone.Channel`, `Tone.Panner3D`, `Tone.Noise`, `Tone.Player`/`GrainPlayer`. Solo is implemented inside the mixer, because Tone's solo is shared across the whole context. One listener source app-wide. | — |
| Post FX on render-3d | **three's `EffectComposer` + passes**, inside render-3d's own renderer, which avoids moving depth across contexts | MIT | No new dependency; matches our three. | `postprocessing` (caps three below 0.188); revisit only if profiling says so. |
| Particles | **`three.quarks`** | MIT, 2026-11 | Active emitter system. | `three-nebula`. |
| Splats | **`@sparkjsdev/spark`** | MIT, 2026-10 | Active. | `@mkkellogg/gaussian-splats-3d` (2025-01). |
| Physics | **`@dimforge/rapier3d-compat`** (wasm inlined, no CDN) | Apache-2.0, 2026-09 | Active, deterministic. | `cannon-es` (2022). |
| 3D text | **`troika-three-text`** (its blob workers are allowed by `worker-src blob:`) + three's `TextGeometry` | MIT, 2026-11 | Crisp, any font. | — |
| Avatars and stage | **`@hackbuild/avatar`, `presence`, `lipsync`, `ik`, `retarget`, `rig`, `environment`, `cameras`** + `@pixiv/three-vrm` 3.6 | MIT | `loadAvatar()` returns an `Object3D` for LATCH's scene; `loadEnvironment(preset, scene, renderer)` takes our renderer. | `@hackbuild/avatar-host`: `AvatarStage` owns its own WebGLRenderer, which would be a 4th context. |
| Pose landmarks → avatar | **Spike:** `kalidokit` (MIT, last 2022) vs our own on `rig` + `ik` | — | — | Decide after the spike. |
| AI jobs | **`@hackbuild/imagegen`, `stems`, `notes`, `vision`, `speak`, `listen`, `transcribe`, `structured`, `character`, `memory`, `embed`, `chat`, `agent`, `biosignal`** in `ai.worker.ts`, with LATCH's runtimes injected | MIT | Ours. Worker-safe (no DOM use in imagegen, stems, notes, vision or depth-mesh). `notes` needs tfjs: **bundle it.** | A separate hub worker: it contradicts the approved AI plan, and a hub can't queue work in another worker. |
| Depth → point cloud or mesh | **`@hackbuild/depth-mesh`** (wasm inlined) | MIT | Ours. | — |
| CSV / YAML / XML | **`papaparse`** / **`yaml`** / **`fast-xml-parser`** | MIT / ISC / MIT | Standard, maintained. HTML selection uses `DOMParser`. | — |
| Cron, sun times | **`croner`** + **`suncalc`** | MIT / BSD-2 (from its repo LICENSE) | Small, correct. | — |
| Files | **`browser-fs-access`** | Apache-2.0, 2026-11 | Progressive File System Access with a download fallback. | — |
| Presets | **Our own small store** | — | Borrows two ideas from `@hackbuild/tunables`: save only values that differ from defaults, and versioned migrations. | `@hackbuild/tunables` itself: a parameter registry for agent tuning that would duplicate LATCH's control definitions. |
| Microcontrollers | **`conduyt-js`** 1.0.0 (yours, virgilvox) | MIT | Our protocol over WebSerial. | `firmata-io` (2022). |
| Stream Deck | **`@elgato-stream-deck/webhid`** | MIT, 2026-11 | Maintained. Needs the E3 HID chooser in Electron. | — |
| DMX / Art-Net / sACN / OSC over UDP | **The CLASP bridge** through LATCH's CLASP connection | MIT/Apache | Ours, and it sends today. Upstream first: a whole-universe address (`/artnet/{u}` with a byte array, one packet) and the addressing doc fix (§1 bug 14). | `dmxnet` (2022), separate `osc`/`sacn` stacks. |
| Corner pin | **Write it** (4-point homography in `logic.ts`) | — | Small and testable. | — |
| Shader utilities | **Write them, or port from MIT sources** | — | — | `lygia` (Prosperity/Patron, non-commercial). |
| Plugins, NDI | **Defer** | — | — | `@webaudiomodules/sdk` 0.0.12 (2024); `grandiose` (2022). Syphon via `node-syphon` (MIT, 2026-10) later. |

---

## 5. Phases

Effort: **S** is under a day, **M** is 1–3 days, **L** is a week or more. Nodes are listed as
`id` — **Name**, with ports as *in → out*.

### Phase 0: foundations (~1.5–2 weeks)

E0 is done. Then:
1. E2, E14, E6.
2. E7, E8.
3. E3.
4. E9, E10.
5. E5.
6. E4.
7. E11, E12, E13.
8. E1 last, with a full Chrome visual smoke before merging.

E11–E13 can slip to the phase that first needs them (Phases 3, 2 and 4).

### Phase 1: quick wins (~2 weeks)

**1.1 Feedback and frame delay** (TouchDesigner Feedback, Cache and Time Machine; Max `jit.fx.tp.delay`; Gem `gemframebuffer`). Needs E0.

- `feedback` — **Feedback FX**: `source`, `reset` → `texture`.
  - Controls: Amount, Zoom, Rotate (°), Offset X/Y, Hue Shift, Blur.
  - **How:** two targets alternated (`${id}_a_…` / `${id}_b_…`, freed by E0's prefix rule). One effect pass samples the source (iChannel0) and the previous frame (iChannel1).
  - Defaults (Amount 0.9, Zoom 1.01) show trails at once.
- `frame-delay` — **Frame Delay**: `source`, `frames` → `texture`.
  - Defaults to half resolution. Maximum frames are capped by resolution: 1080p RGBA8 is about 8.3 MB a frame, and the guard is 256 MB.
  - **v1 is delay only.** The per-pixel "Time Machine" mode needs a texture-array or atlas render target (the renderer makes only 2D targets today), so it's a follow-up.
- Tests: target alternation, memory cap (`logic.ts`), and deleting the node frees every target.
- Effort: **M**.
- **Done (2026-11-29).** Feedback's GLSL is `services/visual/fx/feedback.ts` (iChannel1 = previous frame, bound by the node) with a Mix select (lighten / add / over) and a Reset trigger; a resize also clears the trail. Frame Delay: Delay (frames) wireable, Resolution full/half/quarter (half default), a `delay` output with the delay actually used after the 256 MB cap; a shorter delay frees unneeded slots at once. Both register targets as `${id}_a/_b` and `${id}_r<k>`, freed on delete (verified in Chrome: 33 targets → 0 while running). The scaffolder's duplicate check was matching control ids (`feedback` on the audio Delay) and was fixed. Example: Echo Tunnel.

**1.2 Texture pack** (TouchDesigner TOPs, Max `jit.fx.*`). One folder per node; GLSL in `services/visual/fx/`; needs E8.

| Group | Nodes | Notes |
|---|---|---|
| Geometry | `image-fx-crop` · `image-fx-tile` (count X/Y, mirror tiles) · `image-fx-mirror` (left, right, top, bottom, quad) · `image-fx-lens` (barrel or pincushion) | `image-fx-kaleidoscope` and `transform-2d` exist; tags point to them. |
| Color and keying | `image-fx-levels` (in black/white, gamma, out black/white; inverting is out black above out white) · `image-fx-threshold` (GPU, softness) · `image-fx-luma-key` · `image-fx-color-map` (brightness → colors, using `color-ramp`'s palettes plus the `gradient` widget) | `cv-threshold` stays (exact, OpenCV). The two descriptions say which to pick. |
| Relief | `image-fx-emboss` · `image-fx-normal-map` | Edge detection exists as a shader preset and `cv-canny`; it's promoted to `image-fx-edges` only by reusing that preset's GLSL. |
| Looks | `image-fx-glow` (multi-pass) · `image-fx-zoom-blur` · `image-fx-tilt-shift` · `image-fx-painterly` (Kuwahara) · `image-fx-crt` · `image-fx-film-grain` · `image-fx-pixel-sort` (progressive, **M**) | |
| Blending | Extend `blend` modes: difference, subtract, lighten, darken, soft light, hard light, color dodge, color burn | No texture switch: `select` already switches any type. `blend` (normal + mix) crossfades. Both tips say so. |
| Generators | Promote the existing shader presets to discrete nodes, the way image-fx was promoted: `noise-texture` (from `noise`), `gradient-texture` (from `gradient`), `shape-texture` (from `circles`, plus rectangle, polygon, ring), `test-pattern` (new: grid, bars, circles) | Reuses existing GLSL; uses E8's `generator` flag. |
| Reading images | `analyze-image` → average color, brightness, brightest point · `pixel-at` (x, y) → color | Asynchronous read-back of a tiny target through a WebGL2 pixel-pack buffer and fence (`services/visual/readback.ts`), so it never stalls the frame. |

- Tests: each effect's uniforms are valid; ids unique; a dev-only page compiles every effect during the phase's Chrome check (CI has no WebGL).
- Budget: under about 1 ms per one-pass effect at 1080p, measured.
- Effort: **M** overall.
- **Done (2026-11-29).** 17 effects + Pixel Sort, 8 blend modes, 4 generators, Analyze Image and Pixel At, example Neon Static. Each effect is `services/visual/fx/<name>.ts` + a thin node + a 3-line co-located test (`tests/helpers/fxNodeTest.ts`); `src/renderer/dev/fxCheck.ts` compiles and times every effect in the browser. Measured at 1080p: every one-pass effect under 0.9 ms after fixes (Painterly 3.9 → 0.8 ms via bilinear sampling at half size, Tile reads a half-size copy, Tilt-Shift skips the sharp band); Glow 1.4 ms over 4 passes; Pixel Sort 0.6 ms per step, half resolution by default. Noise and Gradient Texture reuse the shader presets' GLSL through `asGenerator`. `services/visual/readback.ts` reads tiny probe targets through a PBO and fence. Found and fixed on the way: shader colour controls holding `[r, g, b]` showed black; a uniform first set after compile is never uploaded by three (presets can now mark node-driven uniforms `hidden`).

**1.3 Input pack.** Needs E3, E5 and E7.

- `pointer` — **Mouse & Touch**: → `x`, `y` (0–1), `down`, `buttons`, `wheel`, `pressure`, `tiltX`, `tiltY`, `pointerType`, `touches`, `count`, `click`.
  - Area: Main Output / an output window / the whole page.
  - A pen is a pointer, so there's no separate pen node.
- `device-motion` — **Phone Motion**: → `tiltX`, `tiltY`, `heading`, `accelX/Y/Z`, `rotationRate`, `shake`.
  - An "Allow motion" action handles iOS.
- `screen-capture` — **Screen Capture**: → `texture`, `video`, `audio`.
  - A "Pick screen" action. The output goes through `resolveEffectSource`.
  - Desktop browsers, and Electron through E3's handler.
- `clock` — **Clock**: → `hour`, `minute`, `second`, `weekday`, `day`, `month`, `year`, `dayPhase` (0–1), `sunrise`, `sunset` (with latitude/longitude, via `suncalc`), `secondTick` / `minuteTick` / `hourTick`.
  - The ticks are named so they don't collide with "clock" elsewhere.
- `location` — **Location**: → `latitude`, `longitude`, `accuracy`. Low priority.
- **Keep the screen awake** is a toggle on Main Output and output windows, not a node.
- Effort: **S** each.
- **Done (2026-11-29).** All six, plus example Light Painter. Code disagreed with the plan in two places, now followed: Main Output had no controls, so Keep screen awake is a `keepAwake` control with a footer button (output windows don't exist yet; they'll take the same toggle); geolocation and wake lock are off in the desktop app (E3), so Location is web-only and the toggle hides there. Desktop keep-awake: approved by the maintainer and added as a main-process `powerSaveBlocker` behind one boolean IPC call (`power:keepAwake`), released if the page goes away. Clock's latitude/longitude became inputs so Location wires in. Node actions may return a message the button shows (Allow motion looked dead on desktop, where nothing needs allowing). Phone Motion, Screen Capture's picker and real geolocation still need a hand test on real hardware/prompts; Chrome checks used stand-in streams and sensors.

**1.4 Control pack: extend first** (Max `drunk`, `urn`, `decide`, `prob`, `uzi`, `histo`, `qlist`).

- **Extend `random`:** a new **Kind** select (uniform default / walk / shuffle / weighted) beside the existing timing `mode`.
  - Walk adds a step size.
  - Shuffle draws without repeating until every value has been used.
  - Weighted takes a `weights` array, with a Learn option that trains the existing `Markov` on an input sequence.
    - **Code check (2026-11-29):** there is no Markov node. Learning is compositional instead: wire a Histogram's `counts` into Weighted's `weights` input. No Learn option.
  - New additive output: `index`.
- **Extend `counter`:** make `step` wireable as an input. That covers Max's `accum`, so there's no separate `accumulate` node.
- **New nodes:**
  - `chance` — **Chance**: `trigger` → `yes`, `no`. Probability.
  - `repeat` — **Repeat**: `trigger` → `trigger`, `index`, `done`. Count, spacing (frames or ms).
  - `histogram` — **Histogram**: `value` → `counts`, `mostCommon`. Bins, window.
  - `cue-list` — **Cue List**: `play`, `stop`, `goto` → `value`, `cue`, `index`. Text cues such as `0:00.0  intro  0.2`; loop.
- **Extend `changed`** with "By at least" (deadband).
- **Not added:**
  - Peak hold: `slew-limiter` has rise and fall.
  - Array pattern: `lfo` + `array-range` cover it; revisit only if examples show a need.
  - Trigger order: LATCH evaluates in topological order every frame.
  - Unpack: `array-get`/`object-get` cover it.
- Effort: **S** each.
- **Done (2026-11-29).** All of it, plus example Restless Shapes. Code disagreed with the plan once: there is no Markov node, so Weighted learns by wiring a Histogram's counts into its weights instead of a Learn option. Random moved fully into its folder (the last of `executors/math.ts`). Text controls gained `props.multiline` (a textarea) for Cue List. Repeat keeps fires at least two frames apart, since triggers are rising-edge.

**1.5 Docs and LLM reference** (maintainer request, 2026-11-29). Closes M1, after 1.4.

- **Update every doc** to match the code: README, `docs/nodes/` (regenerate), architecture notes, contributing, the example list, node counts.
- **Separate agent-only material:** move notes and files written for coding agents (handoffs, audits, plans, session logs, agent rules) out of the public docs into one folder, e.g. `docs/agents/`.
  - Fix every link that pointed at the old paths (CLAUDE.md, README, memory pointers, the docs index).
  - What stays public: user and contributor docs (getting started, nodes, file format, WebMCP agent access, contributing).
- **Public LLM reference** (`docs/LLM_REFERENCE.md`, also served from the site as `llms.txt`-style plain text): everything a language model needs to write valid LATCH flows for someone.
  - The flow file format (nodes, edges, positions, control values, `formatVersion`), with a small complete example.
  - Every node: id, name, category, what it does, inputs and outputs (id, type), controls (id, type, default, range or options), and its tips.
  - Port types and which connect, trigger semantics (rising edge, one frame), how textures, audio and video flow, capability requirements.
  - Patterns: a few short complete flows (visual chain, audio-reactive, input → shader, show control) and common mistakes.
  - **Generated from the registry** like `npm run docs:nodes`, with a staleness test, so it can't drift from the code.
- Effort: **M**.
- **Done (2026-11-29).** 58 agent-only files moved to `docs/agents/` with their layout kept (so links between them still work); every markdown link in the repo was re-resolved against the new paths, plus path mentions in code comments, CLAUDE.md and agent memory. New public `docs/README.md`; README, CONTRIBUTING, the architecture docs and CLAUDE.md corrected (node counts, co-located layout, custom-node files, removed Meyda/ffmpeg). `src/renderer/utils/llmReference.ts` generates `docs/LLM_REFERENCE.md` = `public/llms-full.txt` (~360 KB: format, value rules, port-type table, every node, 8 gallery flows) and `public/llms.txt` (index + one-line catalog, ~23 KB); `npm run docs:llm`. Its test loads every example as LATCH would (known types, real ports, compatible types) and checks the README's node count. A pasted example from the served file opened with all wires and played in Chrome. Code disagreed with the draft once: Import takes `.json`, so the reference says `name.latch.json`.

### Phase 2: capture and performance (~2.5 weeks)

**2.1 Recording.** Needs E9 and E10.

- `record-video` — **Record Video**: `texture` (optional; default is the output surface), `audio` (optional; default is the master), `record`, `stop` → `recording`, `seconds`, `file`, `done`.
  - Format: Auto (best webm/mp4) / PNG sequence. PNG writes a folder through File System Access, with a zip fallback via `fflate` rather than one download per frame.
  - FPS, Quality, Filename, Auto-download. Record/Stop through node actions.
  - `services/capture/recorder.ts` wraps `@hackbuild/media`. Video comes from the E9 surface canvas (`captureStream`), never per-frame `renderToCanvas`.
- `record-audio` — **Record Audio**: compressed, or WAV through lazy bellows `encodeWav`.
- **Main Output gets a Record button:** one click, no wiring.
- **What audio is captured:** the master gain carries Tone and bellows. Three sources bypass it today:
  - `video-player` (plays from the `<video>`). Route it through `createMediaElementSource` into the master, as part of this item.
  - Browser `speechSynthesis` (`text-to-speech`). It can't be captured; the docs say so. Phase 7's Kokoro voice can be.
  - The emulator (its own audio context). Excluded, and documented.
- Recorders finalise on Stop and on dispose.
- Effort: **M**.
- **Done (2026-11-29).** `services/capture/recorder.ts` (captureStream + `@hackbuild/media` `record`, `audioStreamOf`, `fileNameFor`, swappable `saveFile`), `outputRecording.ts` (Main Output's Record, keyed by output id so it survives the preview unmounting), `pngSequence.ts` (folder via File System Access or an fflate zip capped at 1 GB), `pcmCapture.ts` (WAV: a blob-loaded AudioWorklet tap + bellows `encodeWav`, 30-minute cap). Record Video and Record Audio live in `outputs` (also listed under Visual and Audio). Video Player's sound goes through the master via `createMediaElementSource` (source cached per element; gain sets the volume) and is a new Audio output. Found on the way: a MediaStream destination fed only silence gives Chrome's MediaRecorder no audio frames, so the file was empty; the stream now carries a ConstantSource(0). Node actions now receive the node's control values (node.ts may not import stores). Checked in Chrome with real clicks: webm 1280×720 with audio, a 22-frame PNG zip, WAV and Opus takes of a test tone, and a clip's sound recorded off the master.

**2.2 Output windows, fullscreen and perform mode.** Needs E3, E5, E9 and E10.

- `output-window` — **Output Window**: `texture` → (nothing).
  - Display (Window Management API), Fullscreen, Keep awake. An "Open window" action. Several nodes give several outputs.
- **Web:** a same-origin popup. LATCH's COOP `same-origin` keeps the opener for same-origin popups served with the same headers. The popup draws the E9 surface canvas with `drawImage` on its own animation frame, which also drives the engine tick (E10) when the editor is covered.
- **Electron:**
  - `setWindowOpenHandler` allows same-origin `window.open` for the output route, with `overrideBrowserWindowOptions` (display bounds, `backgroundThrottling: false`). Today it denies all popups.
  - Security review: only the exact output URL, with no Node integration.
- Windows belong to `services/output`, survive Stop, and close when their node is deleted.
- **Main Output gets Fullscreen and Perform.** Perform shows the surface plus the Control Panel; `Esc` returns.
- Effort: **M–L**.
- **Done (2026-11-29).** `services/output/windows.ts`: the window is `public/output.html`, a script-free page the editor draws into on the window's own animation frames (letterboxed; the canvas is the output's shape so pointer positions map onto it), each frame also calling `engine.tick()`; an `output window` keep-awake hold; per-window wake lock; closes on node delete, on its own close, or when the editor unloads, never on Stop. Output Window node: Open/Close actions, This screen / Another screen via `getScreenDetails` (cached once allowed). Desktop: `src/main/outputWindows.ts` allows only `output.html?id=<node id>[&fullscreen=1]` on our origin, opened by the editor (not by an output window); sandboxed, no Node, no webview, and the preload isn't inherited (checked: no `electronAPI`). Code disagreed with the plan once: `backgroundThrottling: false` in the open handler's options didn't take (a covered window's timers ran ~3/s), so `did-create-window` calls `setBackgroundThrottling(false)` on output windows (then 85/s timers, 61/s frames). Fullscreen: an overlay in the editor (`services/output/fullscreen.ts`); Perform: the Control Panel view's perform layout with the app header hidden. Escape is caught in the capture phase (the editor's own Escape handling swallowed it). Found on the way: Control Panel's Back to Editor only set a store value; it now navigates. Checked in Chrome and the desktop app over CDP; fullscreen itself wasn't granted to extension-driven clicks, so the overlay's fallback (filling the window) was what got checked there.

**2.3 Presets and scenes.** Needs E4 (a) and E12.

- **Node presets:** a Properties-panel menu to save, recall, rename and delete.
- **Scenes:** snapshots of exposed controls. The Control Panel gets scene buttons and a morph slider. Numbers and colors interpolate; everything else switches at 50%.
- `scene-morph` — **Scene Morph**: `a`, `b`, `amount`, `recall`.
- `stores/presets.ts` saves only values that differ from defaults.
- **File:** additive `presets` / `scenes` keys at `formatVersion` 2. Unknown keys already round-trip (`fileFormat.ts:88-96`). **No version bump:** bumping would make older builds skip validation (`fileFormat.ts:531-536`).
- Morphs apply through E12. The store is written when the morph is released.
- Effort: **M**.
- **Done (2026-11-29).** `utils/presets.ts` (diff-from-defaults presets, recall patches, interpolation: numbers, `#rrggbb`, number lists; others switch at 0.5), `stores/presets.ts` (per-flow, per-node-type presets; scenes of the exposed controls; panel morph through E12, committed on release or snapped back), `services/scenes` (store-free source, writer and safety filter for the Scene Morph node). UI: Presets section in the Properties panel; scenes bar in the Control Panel (recall on click, rename on double-click, delete, morph between two pickers). File: `flow.presets` / `flow.scenes` at formatVersion 2, sanitised on import, written canonically. Security: presets and scenes never hold or write code-type controls or `_` keys (a file's scene could otherwise slip code past the import trust check; `updateNodeData` re-enables a code node whose code changes), and the node's filter denies everything until the store connects. Found on the way: the morph's "to" picker defaulted to the same scene as "from" after the second save. No example flow: snippets can't carry exposed controls or scenes.

**2.4 MIDI.** Needs E4 (a), E5 and E12.

- **`midi-input`** gets a **Messages** select (notes and CC default / + pitch bend / + program / + aftertouch / MPE / all). It shows only the outputs the selection needs, so the node stays readable. MPE uses bellows `MpeZone`, lazily.
- **`midi-output`** sends the same messages.
- `midi-clock` — **MIDI Clock**: in/out, follow or send.
  - Sending schedules ticks ahead with timestamped `MIDIOutput.send()`. Rev. 1 sent per frame from the metronome, which would jitter up to ~16 ms at 120 BPM.
  - Following derives BPM and transport for the metronome.
- `midi-file-player` — **MIDI File Player**: file/URL/asset, `play`, `stop`, `tempo` → `note`, `velocity`, `trigger`, `notes`, `track`. Uses bellows `parseMidi`.
- `midi-file-recorder` — **MIDI File Recorder**: uses bellows `writeMidi`.
- **MIDI learn and key mapping:**
  - Right-click a control → "Learn MIDI" / "Learn key". This honours the `bindable` flag.
  - Bindings are stored in the flow (next to exposed controls, after E4) with the device name, so another machine's controller can be re-bound.
  - Applied through E12. Listed in a Mappings panel.
  - Lives in `services/input/bindings.ts`.
- Effort: **M–L**.
- **Done (2026-12-01).** Parts 1–2 in 1.8.0 (MIDI service, In/Out, Clock). Part 3 (425eced): the
  `bindable` flag is honoured as an opt-out (sliders, numbers, toggles and non-device selects take a
  binding by default; code, `_` keys and code-node sources never), node buttons (E5 actions) can be
  bound too, a key press is a gesture so gated actions work from keys. Bindings are `flow.bindings`
  (file + IndexedDB, sanitised), applied through E12 while playing and committed when the control
  rests (400 ms), on Stop or a flow switch; written directly while stopped. MIDI is listened to only
  when already allowed (`midiAllowed`); Learn MIDI asks in the click. Right-click menu
  (`ControlBindMenu`, via `data-bind-*` attributes on every control surface) and a Mappings sidebar
  tab. Part 4 (a4b09eb): `services/midi/midiFile.ts`, MIDI File Player and Recorder, example MIDI
  File Song with an original file in `public/samples`. Differs from this plan: player outputs follow
  MIDI In's names (`note`, `velocity`, `hit`, `noteOn`, `held`), not `trigger`/`notes`; MPE not done.

**2.5 Scheduler** (Node-RED `inject` + cron).

- `schedule` — **Schedule**: → `trigger`, `next`.
- Daily at a time / cron / sunrise or sunset ± minutes, via `croner` + `suncalc`. "Every N seconds" is the existing `interval`.
- Runs from a timer, not animation frames, so it fires while hidden (E10).
- Shows "next: today 18:42".
- Effort: **S**.

### Phase 3: audio (~2.5 weeks)

**3.1 Mixing and space:**

- `mixer` — **Mixer**: `a`–`d` → `audio`, `levels`.
  - Per channel: level, pan, mute, solo, as a `ui` row of knobs.
  - `Tone.Channel` per input, with solo handled inside the node.
- `panner-3d` — **3D Panner**: `audio`, `x`, `y`, `z` → `audio`. HRTF or equal power; rolloff.
  - The listener comes from one place, a "Listener" setting on render-3d's camera, because the context has a single listener.
- `audio-noise` — **Noise (audio)**: white / pink / brown. Uses `Tone.Noise`.
- Effort: **S** each.
- **Done (2026-11-29).** Mixer (`Tone.PanVol` + `Tone.Meter` per channel; solo resolved inside the node, since Tone's `Channel.solo` is context-wide), 3D Panner (`Tone.Panner3D`, HRTF/equal power, rolloff, full-volume distance), Noise (audio), and an **Audio listener** toggle on 3D Camera (`services/audio/listener.ts`; one listener per context, last camera wins). UI rows gained `inline` (widgets side by side) for the channel strips. Checked in Chrome with real sound: per-channel levels, solo and mute.

**3.2 Sampler and looper:**

- **Extend `audio-player` instead of a new sampler:**
  - Loop start and end, scrub `position` (0–1), reverse, record from an audio input.
  - Pitch independent of speed, via lazy bellows `timeStretch`, offline.
  - A waveform view with the existing `wave` widget. Display name: "Audio Player / Sampler".
- `looper` — **Looper**: `record`, `overdub`, `play`, `clear`, `audio` → `audio`, `state`, `length`.
  - Loop length is set by the first take, or snapped to bars when a metronome is wired.
  - Overdub runs in an AudioWorklet (`services/audio/looper.worklet.ts`).
- Effort: audio-player **M**, looper **M–L**.
- **audio-player done (2026-11-29).** Loop start/end, reverse, Position in (scrub) and out (playhead), Pitch in semitones via bellows `pitchShiftOffline` (clips up to 60 s, worked out once per setting), recording from a wired input through the PCM capture (`stopRaw`). Code disagreed with the plan once: the `wave` widget is an editor that stores a single-cycle wavetable in a control, not a clip overview, so there's no waveform view. Found on the way: `player.buffer = x` shares `x`'s samples, and Reverse flips samples in place, so the kept original and anything handed back are copies (`snapshot`). Checked in Chrome: 440 → 878 Hz at +12 with length unchanged, reverse + 7 → 659 Hz, a 2 s recording of a 660 Hz tone. **Looper done (2026-11-29):** `services/audio/looper.ts` (a blob-loaded AudioWorklet with a stereo loop buffer: record, close, play, overdub, stop, clear; position reports ~10/s), one-button Record (start, close, then overdub on/off); snaps to bars from a Metronome's Bar trigger (Metronome has no BPM output, so the bar length is measured between Bar triggers). Checked in Chrome: a 1.6 s loop playing and wrapping; overdubbing a second tone raised the loop's level from 0.022 to 0.053.

**3.3 SFZ instruments:**

- `sfz-instrument` — **SFZ Instrument**: `note`, `velocity`, `trigger` → `audio`.
- Load a dropped folder or a URL.
- bellows `samplerBankFromSfz` + sampler engine on the shared kernel, the way `bellows-soundfont` works.
- **Done (2026-11-29):** `registry/audio/sfz-instrument/{node,sfzManager}.ts`. Also has `notes` (chord) and `gate` like Bellows SoundFont. Code differs from plan: a folder is *picked* with the node's "Choose folder" button (a webkitdirectory input) rather than dropped, and held in memory for the session only: a saved flow keeps URLs, not folders (a folder can't be re-read without a new pick). Stereo samples are averaged to mono (the sampler takes one channel). Checked in Chrome: a one-region .sfz with a generated WAV in a folder loaded (1 region) and a note reached the output (peak 0.022 from silence).
- Effort: **M**.

**3.4 Analysis.** Needs E11.

- **Extend `audio-analyzer`** with Attack and Release on its level output. That's the envelope follower, without a separate node.
- `audio-features` — **Audio Features**: `audio` → `brightness`, `noisiness`, `rolloff`, `zcr`, `onset` (trigger), `onsetStrength`, `mfcc`.
  - Plain labels, technical names in descriptions. Uses bellows descriptors and `OnsetDetector`.
- `loudness` — **Loudness (LUFS)**: → `momentary`, `shortTerm`, `integrated`. Uses `LoudnessMeter`.
- `key-detect` — **Key Detect**: → `key`, `scale`, `confidence`. Uses `ChromaAnalyzer` + `keyEstimate`.
  - Its description contrasts it with `chord-detect`, which works from note numbers.
- No tempo node: `beat-detect` outputs `bpm`.
- Effort: **S–M** each.
- **Done (2026-11-29), with E11:** `services/audio/tap.ts` (E11; see its row), `services/audio/analysis.ts` (`FeatureExtractor`, `Loudness`, `KeyDetector` on bellows `RealFft`/descriptors/`OnsetDetector`/`LoudnessMeter`/`ChromaAnalyzer`/`keyEstimate`, tested on generated signals with real bellows), nodes `audio-features`, `loudness` (+ `truePeak`, `reset`), `key-detect` (+ `keyNumber`, `reset`, a `window` control: chroma is averaged over the last N seconds). Audio Analyzer gained `attack`/`release` (0 = old behaviour). Code differs from plan: `onsetStrength` is our own normalised positive spectral flux (OnsetDetector exposes onset times, not strength); LUFS outputs floor at −70 instead of −Infinity. A lone triad is ambiguous to Krumhansl profiles (a G triad reads B minor), documented in Key Detect's tips. Nodes import the analysers lazily (bellows stays out of the eager registry bundle). Checked in Chrome on a 440 Hz −20 dBFS sine: brightness 440.7 Hz, −20.7 LUFS, true peak −20 dB, A minor, the analyzer's 2 s release decaying; taps freed on delete (1) and Stop (2).

**3.5 Note pattern:**

- `note-pattern` — **Note Pattern**: `step` (trigger, e.g. from a metronome) → `note`, `velocity`, `trigger`.
- A text control in the mini-notation subset (§4), parsed by `utils/patternParser.ts` (pure, fully unit-tested) into bellows combinators. Optional built-in voice.
- Parse errors show inline with the column.
- Effort: **M**.
- **Done (2026-11-29):** `utils/patternParser.ts` (parse → `PatternNode`, `cycleEvents`, `stepsPerCycle`, `stepEvents`; 7 test groups) and `audio/note-pattern`. Also: `[a,b]` chords (comma layers), a `reset` input, a `pattern` input, `notes`/`duration`/`position`/`cycle` outputs, `steps` (0 = auto grid) and `chance` (for `?`) controls. Code differs from plan: it does **not** compile to bellows combinators: bellows' `StepPattern` is whole-step (its `fast` decimates and nothing subdivides a step for `[a b]`), so the parser evaluates Tidal-style cycles with fractional onsets itself and the node maps a cycle onto its Step triggers. `?` is drawn per step (varies each loop), not bellows' `sometimes` mask (fixed per position). No built-in voice: wire Note/Trigger into a synth (optional in the plan). A note name without an octave is octave 4. Checked in Chrome: Metronome 300 BPM → `c4 <e4 g4> [g4,c5] ~` → Synth played 60, 64/67 alternating, the chord, a rest; synth peak 0.084; a bad pattern shows `column 12: "x" isn't a note …` on the node.

**3.6 Offline audio render:**

- Offline render covers bellows sources (the Workstation, bellows instruments) through a dedicated kernel with bellows `renderOffline`. That's the deferred Workstation WAV export.
- Everything else uses `record-audio` in real time. Offline render of an arbitrary live graph isn't feasible.
- Effort: **M**.
- **Done (2026-11-29):** Bellows Workstation gained an **Export WAV** button (and a `ui` layout that keeps every control): `exportWorkstation()` renders one pass of the song from the top plus a 3 s tail, 24-bit, through bellows `b.render()` (a fresh kernel replaying the shared kernel's setup and clock; in the browser it runs in an OfflineAudioContext, off the main thread). Code differs from plan: no separate `renderOffline` kernel is wired by hand; `b.render()` is that, with the setup already recorded. Found and fixed on the way: a render replays *every* clock callback, and the Workstation's `tick` advanced the live song's counters, so a render scrambled the live position (bar 1 → 3 in 0.3 s in the probe). `tick` now plays into a per-render cursor when `b.rendering`, keeps render hits out of the flow's outputs, and other Workstations stay silent in someone else's render. A stopped band exports through a temporary clock callback. Effects after the node's Audio output are not in the file (documented in the tip; Record Audio covers those). Tested with a fake bellows (`workstation-export.test.ts`). Checked in Chrome: a 138.4 s 24-bit stereo WAV in ~7 s, the live bar advancing normally throughout.

**3.7 Audio Code:**

- `audio-code` — **Audio Code**: `audio`, `p1`–`p4` → `audio`.
- A `code` control with `process(input, output, params)` per block, in an AudioWorklet.
- Registered in `CODE_NODE_TYPES` (`services/security/flowTrust.ts:29-32`) and honouring `_codeDisabled`, so imported flows ask first. The import trust prompt shipped in 1.3.0.
- Effort: **L**.
- **Done (2026-11-29):** `services/audio/audioCode.ts` + `audio/audio-code` (also listed under Code). One generic processor module per audio context; each node's code goes over the port and is compiled in the worklet with `new Function` (CSP already allows `unsafe-eval` + `blob:` for Function/bellows), so edits never register new processors. `params` carries p1–p4 (k-rate AudioParams), `sampleRate`, `time`, `frame` and a persistent `state`. An exception stops the code until it changes; output is clamped to ±1 and NaN zeroed. Registered in `CODE_NODE_TYPES` (`'audio-code'`, codeKey `code`): the import prompt stamps `_codeDisabled`, a disabled node sends empty code to its worklet, editing re-enables, and agent-created ones start disabled (existing helper). The node's `AudioCodeNode.vue` wraps the Function node's component (Monaco, disabled banner, Enable code; a wrapper keeps the one-component-per-custom-node test meaningful), which now reads its title, ports and starter code from the definition, with Function's values as the fallback (Function unchanged; checked in Chrome). Checked in Chrome: drive 0.06 → 0.67 with P1, runtime and compile errors reported, a disabled node silent with the review message until Enable code (then 0.5 as coded), 5.0 clamped to 1.0. Not beyond the plan: no new permission, IPC or CSP change; the worklet scope has no DOM, storage or network.

### Phase 4: data, files and show control (~2 weeks)

**4.1 Formats:**

- `csv` — **CSV**: papaparse.
- `xml` — **XML**: fast-xml-parser.
- `yaml` — **YAML**: yaml.
- `html-select` — **HTML Select**: `DOMParser`.
- Adapters in `services/data/formats.ts`. Effort: **S** each.
- **Done (2026-11-29):** `services/data/formats.ts` (lazy `formatLib()` per library, then synchronous parse/write; `memo` over a key list so unchanged input isn't re-parsed each frame) and `data/{csv,xml,yaml,html-select}`. Deps added: papaparse 5.7.1 (MIT), fast-xml-parser 5.12.1 (MIT), yaml 2.9.1 (ISC), @types/papaparse (dev); `npm audit` totals unchanged (24, all pre-existing dev tooling). Each format node reads (`text` input or a pasted multiline control) and writes (`data` input → `text`). XML attributes come out as `@name`, text as `#text`; YAML caps alias expansion at 100 ("billion laughs"); errors carry a row or line. HTML Select uses an inert DOMParser document: checked in Chrome that a `<script>` and an `<img onerror>` in the page never ran and the image was never fetched (happy-dom DOES run them, so that can't be a unit test). `pairsWith` leaves out `split`/`file-open`/`file-save` until 4.2/4.3 add them: add them back then.

**4.2 Message flow:**

- `split` — **Split**: array → one item per frame or trigger, with `index`, `done`.
- `join` — **Join**: N items or until a trigger → array.
- `batch` — **Batch**: every N items or T ms.
- Effort: **S** each.
- **Done (2026-11-30):** `data/{split,join,batch}` + `data/sequenceHelpers.ts` (`itemArrived`, `sameList`). Code differs from plan in the details a frame-based engine needs: an item "arrives" on an Add trigger when Add is wired (exact; counts repeats), else on each change of the value (`sameValue`); Split steps one per frame unless Next is wired, starts over on a different list (equal rebuilt lists count as the same), has Loop, and outputs New item / Done triggers; Join takes Items per list (0 = until Finish) plus Finish and Reset; Batch adds an Overlap for sliding windows and a Send now trigger, with its time limit on the engine clock. Format nodes' `pairsWith` now include `split`. Checked in Chrome: CSV rows → Split (Metronome Next) → Join rebuilt all five rows; Batch of 2 sent `ab`, `cd`.

**4.3 Files:**

- `file-open` — **Open File**: action or drop → `text`, `json`, `bytes`, `url`, `name`.
- `file-save` — **Save File**: `data`, `trigger` → `done`.
- browser-fs-access in browsers, and in Electron through the browser APIs plus the E3 permissions.
- Writing to arbitrary desktop paths through new IPC is out of scope here. It's its own item with a security review (§1 bug 5; the 2026-11 audit flagged bridge exposure).
- Effort: **S** each.
- **Done (2026-11-30):** `services/files/fileAccess.ts` (browser-fs-access 0.39.0, Apache-2.0, loaded lazily; `npm audit` totals unchanged), `inputs/file-open` (also under Data) and `outputs/file-save` (also under Data). Open File: an "Open file…" button (pickers need a click) → text (≤16 MB), json, bytes (≤64 MB), url (a blob URL, revoked on replace/delete), name, size, Loaded; Reload re-reads through the handle. Save File: "Choose file…" picks the file and writes at once; each Save trigger then writes that file in place; with none chosen (or no File System Access) Save downloads. Picked files/handles live for the session, survive Stop, and go with the node (never saved in the flow). Code differs from plan: no drop target (the canvas has no file drop; the button is the way in). **Electron:** `fileSystem` granted to LATCH's own origin for files only, never folders (`fileSystemAllowed` in `src/main/security.ts`, request and check handlers); `fileSystemAccess` capability now true on desktop. No new IPC. Checked in Chrome with stand-in pickers (the native dialog can't be driven): opened a CSV (text, blob URL), chose a save file (written at once), two Saves wrote it in place, no downloads. Needs a hand test: Open File and Save File in the desktop app's native dialogs.

**4.4 Store:**

- `store` — **Store**: `key`, `value`, `set`, `get` → `value`.
- Scope: this flow (default) or all flows.
- Needs a Dexie `version(2)` migration adding the table (`database.ts:68-76`).
- Effort: **S–M**.
- **Done (2026-11-30):** `services/data/store.ts`, `data/store`, and a Dexie **`version(3)`** migration adding `store: 'id, scope, updatedAt'` (code differs from plan: version 2 was already taken by the assets table; additive, existing tables untouched). Synchronous reads from a cache filled on first use; writes update the cache at once (Store nodes with the same name see it next frame) and reach IndexedDB 200 ms after the last change, latest wins. Scope: this flow (the node's flow is found through a lazily imported flows store; node files can't import stores) or all flows (`*`). Inputs: Value, Set (unwired: remember on change; the value present at load is only a baseline, so an upstream node restarting doesn't overwrite what was kept), Read again, Clear, Name; outputs Value, Has value, Changed, Error. Only plain data, byte arrays and Blobs are kept. Values aren't in the flow file. Known: deleting a flow leaves its stored values behind (harmless, not yet cleaned). Checked in Chrome: the real upgrade kept all 27 flows; 4242 stored, a full reload later (with Set not fired and Value changed to 7) read 4242 back.

**4.5 Catch errors.** Needs E13.

- `catch-errors` — **Catch Errors**: → `message`, `node`, `trigger`, firing when an error appears or changes.
- Scope: all nodes or chosen nodes.
- Effort: **S**.
- **Done (2026-11-30), with E13:** `engine/errorEvents.ts` (`reportNodeError`, called by the engine after every node with its soft or thrown error; only changes become events, so a per-frame error is one event; `onNodeErrorChange`, `errorEventsSince`, `currentNodeErrors`; cleared on Stop, a deleted node's entry dropped by GC) and `logic/catch-errors`: Message, Node (label, else type), Node ID, Caught, Cleared, Errors now; Watch takes names, types or IDs (empty = all). It reads every error since Play (audit 2026-11-30: it used to start from its own first frame, so an error raised earlier in that same first frame was never caught); it ignores its own. The engine checks `errorChanged()` before building an event, so nothing is allocated per node per frame. Checked in Chrome: an HTML Select with selector `[` fired Caught once over a second with the message and "Scraper", Errors now 1, then Cleared on fixing it.

**4.6: skipped for now (maintainer, 2026-11-30).** Not built; the CLASP change stays unrequested.

**4.6 Show control through the CLASP bridge:**

- **Upstream first,** in CLASP:
  - A whole-universe address: one Set with a byte array → one packet.
  - Fix the addressing doc.
- `dmx-out` — **DMX Out**: `values` (array) or `ch1`–`ch8` → `sent`.
  - Protocol Art-Net / sACN / USB DMX. Universe, start channel. Fixture type: dimmer / RGB / RGBW / moving head.
  - Sends **integers 0–255**, **only changed channels**, at most **44 Hz**, or the whole universe once the upstream address exists.
  - Tips cover bridge setup: sACN set to send, the universe configured.
- **Extend the `osc` node** with "Send through CLASP bridge (UDP)", publishing to `/osc/...`.
- Running the bridge natively inside the desktop app is a separate **L** item with a security review. The `nativeClaspRouter` flag has no code behind it today.
- Effort: **M**.

**4.7 Hardware:**

- `conduyt-board` — **CONDUYT Board**: `conduyt-js` over WebSerial; pins, analog, servo, NeoPixel. `requires: ['serial']`.
- `stream-deck` — **Stream Deck**: `@elgato-stream-deck/webhid`; keys → triggers, textures → key images. `requires: ['webHid']`, with the E3 HID chooser in Electron.
- Effort: **M** each.
- **`conduyt-board` done (2026-11-30):** `services/hardware/conduyt.ts` (conduyt-js 1.0.0, MIT, loaded lazily) + `connectivity/conduyt-board` (also under Outputs and Inputs). Choose board… picks the port (requestPort needs a click); it stays for the session and Play reconnects without asking; the connection closes on Stop/delete (reads stopped, 50 ms settle, then disconnect, per the CONDUYT notes). One output pin (on/off or PWM), one input pin subscribed (analog polled at 50 Hz or digital on change; raw and 0–1), a servo (ConduytServo) and a NeoPixel strip (ConduytNeoPixel, one colour or one per pixel; at most one update running and one waiting). Commands go one at a time; writes only on change. NAKs read as plain reasons ("that pin does not exist on this board"). Tested against a fake device; checked in Chrome that the SDK loads and a failing port shows its error. **Needs a board:** connect, LED, pot on A0, servo, strip. Found on the way, not changed: the old `serial` node calls `requestPort()` from its executor, not a click, which Chrome may refuse outside the desktop app.
- **`stream-deck` done (2026-11-30):** `services/hardware/streamDeck.ts` (@elgato-stream-deck/webhid 7.9.0, MIT, lazily) + `inputs/stream-deck` (also under Connectivity and Outputs). Choose Stream Deck… (WebHID needs a click; the desktop app's E3 HID chooser) keeps the deck open for the session; after a reload Play reopens the one deck the site may already use (checked every 3 s, not every frame: the first version polled per frame, 102 lookups in 2 s, caught in the browser check). Outputs Key down/up, Key, Held keys, Key count, Model; Key colors (one or per key, sent on change) or an Image texture spread across the panel (`probeTexture` at the panel's size, rows flipped, ≤15 fps); Stop blanks the keys, delete closes the deck. Rotary encoders and the Plus's touch strip are not mapped yet. Tested with a fake deck. **Needs a deck:** presses, colours, an image.

**Examples for Phases 3–4 (maintainer request, 2026-11-30): done.** Pattern Garden (Note Pattern, Mixer, Noise, Audio Features, Audio Analyzer attack/release, Key Detect), A Year of Weather (CSV, Split, Batch), Crushed Strings (Audio Code, LFOs, Loudness), Loop Station (Looper with bar snapping, Note Pattern, Gate, Loudness). Each played in Chrome.

**4.8 decision (maintainer, 2026-11-30): "just include it": use the standard GPL `@ffmpeg/core` (x264 included).** It is fetched at runtime (not bundled), and its GPL notice is added to THIRD_PARTY_LICENSES by hand.

**4.8 FFmpeg nodes (investigate first; maintainer request, 2026-11-29).** A new `ffmpeg` category running ffmpeg compiled to WebAssembly (`@ffmpeg/ffmpeg`), in a worker, in the browser and the desktop app alike.

- **Check before building:**
  - Licence: the standard `@ffmpeg/core` build includes x264 (GPL). Either an LGPL-only build (no x264; H.264 through the browser's own WebCodecs instead) or a decision from the maintainer. It must pass the E14 licence allow-list.
  - Size and loading: the core is ~30 MB. Fetch it only when a node first runs, cache it like the AI models, and show progress. The multi-threaded core needs SharedArrayBuffer; LATCH is cross-origin isolated (COEP credentialless, coi-serviceworker elsewhere), so check both cores on every host.
  - Memory: files live in ffmpeg's in-memory file system. Cap input sizes and free files after each job.
- **Candidate nodes** (files in and out as Blobs, from File, Record Video/Audio or a URL):
  - `ffmpeg-convert`: change container or codec (webm → mp4, wav → mp3), with presets.
  - `ffmpeg-trim`: cut a clip by start and end time.
  - `ffmpeg-extract-audio` and `ffmpeg-frames` (frames at a rate, as textures or images).
  - `ffmpeg-frames-to-video`: turn a PNG sequence (2.1) into a video.
  - `ffmpeg-gif`: an animated GIF with a palette pass.
  - `ffmpeg-probe`: duration, size, codecs.
  - `ffmpeg-command`: a raw argument list, for power users (no shell; inputs only from the node's own files).
- **Ties in with:** Record Video's output format (record webm, offer mp4 through convert), the PNG sequence, and Phase 2.3's export story.
- Effort: **S** to investigate; **M** for the first nodes once the licence and loading are settled.
- **First nodes done (2026-11-30):** new drop-in category `registry/ffmpeg/` (`category.ts`), `services/media/ffmpeg.ts` (ffmpeg.wasm single-thread `@ffmpeg/core` 0.12.10, GPL, fetched from jsdelivr on first use with progress and kept in Cache Storage; one engine, jobs one at a time, inputs capped at 512 MB, every in-memory file deleted after each job, engine terminated when the last FFmpeg node goes), `ffmpeg/shared.ts` (Source, Run, Auto, File/URL/Progress/Status/Error; superseded jobs dropped; URLs freed), nodes `ffmpeg-convert` (MP4 H.264, WebM VP8, palette GIF, MP3, WAV; width and frame rate), `ffmpeg-trim` (instant stream-copy cut or exact re-encode), `ffmpeg-probe`. Record Video gained a `take` output (the last take as a Blob) so recordings feed FFmpeg directly. `@ffmpeg/ffmpeg`/`@ffmpeg/util` (MIT) are excluded from Vite's pre-bundling (their worker needs `import.meta.url`); the core's GPL notice is in `scripts/licenses/ffmpeg-core-notice.txt` (listed in THIRD_PARTY_LICENSES). No CSP change: `connect-src https:`, `blob:` scripts/workers and `wasm-unsafe-eval` were already allowed. Example: GIF Maker. Checked in Chrome with real ffmpeg.wasm: a canvas WebM (VP8 320×240 1.47 s) → MP4 (H.264, probe-confirmed), → GIF (240×180, 12 fps); GIF Maker recorded 3 s and wrote a GIF89a in place. Not yet: `ffmpeg-frames-to-video`, `ffmpeg-command`, the multi-thread core.

### Phase 5: 3D (~3 weeks; needs E1)

**CONDUYT category (maintainer request, 2026-11-30):** ✅ done. "conduyt should be its own category with
multiple nodes" — `registry/conduyt/` (drop-in category, 12 nodes): `conduyt-board` (id kept; v2,
`migrate()` turns on `legacyPins` for 1.6 flows) outputs a new `device` port type; Digital Out, PWM Out,
Digital In, Analog In, Servo, NeoPixel, OLED Text, DHT Sensor, Encoder, Stepper, Datastream take it.
Shared queue per board (`services/hardware/conduyt.ts`: `run`, `send` latest-wins per channel,
`watch` polled pins, module `claim`s since the firmware has one of each module). Encoder, pins and
datastreams are polled because the SDK's event listeners can't be removed. Not done: PID module, raw
I2C, OLED bitmaps (a texture → 1-bit image). **Needs the maintainer's hardware** for every module, and
the datastream read reply format (decoded tolerantly: with or without a leading index).

**5.1 render-3d effects:** ✅ **done (2026-11-30).** Tone Mapping (None / ACES Filmic / AgX / Neutral)
and Exposure; an Effects toggle reveals Bloom, Depth of Field, Ambient Occlusion (GTAO) and Vignette,
each with its own settings. `services/visual/postfx.ts`: one `EffectComposer` per node in
ThreeRenderer's context (`getRenderer()`, services only; `renderToCanvas` takes a draw callback),
rebuilt only when the scene, camera (near/far) or enabled set changes. Followed the code where the plan
was loose: tone mapping alone needs no composer (the renderer applies it to the canvas render and it is
put back afterwards, since the renderer is shared); Vignette runs after the output pass (in HDR it
can't darken a bright corner, found in Chrome); with Include Depth and tone mapping or effects on,
depth still comes from the target render and the texture is the canvas. Example: **Firefly Bokeh**.
Chrome: each effect changes the output as expected (vignette corner 15 → 0, AO and DOF render), all
four together at 60 fps, no errors.


- Tone Mapping (ACES / AgX / none) and Exposure.
- An Effects section, off by default: Bloom, Depth of Field, Ambient Occlusion, Vignette.
- `EffectComposer` runs inside render-3d's own renderer, so depth never crosses contexts. Code in `services/visual/postfx.ts`.
- `ThreeRenderer` gets a services-only `getRenderer()`; its renderer is private today.
- Effort: **M**.

**5.2 Environment:** ✅ **done (2026-11-30).** `environment-3d` (**Environment**) sits between Scene 3D
and Render 3D (`scene` → `scene`, not `→ object`: an environment is a scene property, not an object).
Light from a built-in studio (RoomEnvironment), a physical Sky (sun elevation/azimuth wireable, haze,
clouds, an optional shadow-casting sun that warms and dims near the horizon) or an HDRI URL (input or
typed); intensity, background on/off, blur, brightness; replaces Scene 3D's fallback lights. Scene 3D
cooperates through two `scene.userData` flags. Code: `services/visual/environment.ts` (PMREM in the 3D
context; sky rebuilds throttled to 100 ms and rounded; stale HDRI loads dropped). Followed the code over
the plan on presets: `@hackbuild/environment` 0.1.2 stages a character in Kenney-kit sets whose HDRIs
and models LATCH would have to host, and it changes the shared renderer's tone mapping, so it is not
used; hosting those kits is a **maintainer decision** if presets are wanted later. Chrome: studio,
sky (day and sunset, sun shadows on a floor) and a Poly Haven HDRI (loads under COEP) all render.
Example: **A Day Goes By**.


- `environment-3d` — **Environment**: `scene` → `object`.
- Presets via `@hackbuild/environment`, or an HDRI via three's HDR loader + PMREM (cube-based since r187). Intensity, background, blur, shadows.
- Effort: **S–M**.

**5.3 Cameras:**

- `camera-3d` gets a **Mode** select (fixed / orbit / follow / first person) plus Shake.
- Mode-specific controls are gated with `when`, because the node already has 11 controls.
- Driven by `@hackbuild/cameras`.
- Effort: **S–M**.

**5.4 Clips:**

- `gltf-loader` keeps `animations`.
- `clip-player` — **Clip Player**: `object`, `play`, `stop`, `speed`, `clip` → `object`, `time`, `done`.
- `AnimationMixer` in `services/visual/animation.ts`.
- Effort: **S–M**.

**5.5 Formats:**

- `gltf-loader` also reads OBJ, FBX and USD(Z). Display name "3D Model"; the id is unchanged.
- Effort: **S**.

**5.6 Geometry:**

- `line-3d` — **Line 3D**.
- `text-3d` — **Text 3D** (troika or extruded).
- `lathe-3d` — **Lathe 3D**.
- `heightfield-3d` — **Heightfield 3D**: a texture through `convertToThreeTexture`.
- Effort: **S** each.

**5.7 Picking:**

- `pick-3d` — **Pick 3D**: `scene`, `camera`, `x`, `y` → `object`, `point`, `normal`, `hit`.
- Effort: **S–M**.

**5.8 Particles:**

- `particles-3d` — **Particles 3D**, using three.quarks.
- Effort: **M**.

**5.9 Depth to 3D:**

- `depth-mesh-3d` — **Depth to 3D**: point cloud or mesh, plus STL export. Uses `@hackbuild/depth-mesh`.
- Effort: **M**.

**5.10 Splats:**

- `splat-3d` — **Gaussian Splat**, using Spark.
- Effort: **M**.

**5.11 Physics:**

- `physics-world` — **Physics World**.
- `physics-body` — **Physics Body**.
- Uses Rapier. `collide-3d` stays.
- Effort: **L**.

**5.12 WebXR:**

- "Enter VR/AR" on render-3d, plus hand tracking. It needs a presenting render loop.
- Effort: **L**. Last.

### Phase 6: characters (~2–3 weeks; needs E1)

The placement (a new "Characters" category or 3D) is decision 6. Avatar handles live in
`services/visual/avatars.ts`, keyed by `Object3D`, so ports stay `object3d` and plug into `scene-3d`.

**6.1 Avatar:**

- `avatar` — **Avatar**: VRM / GLB / FBX / Mixamo / MMD → `object`, `ready`, `warnings`.
- Expressions, wardrobe, and the model's licence shown on the node.
- Effort: **M**.

**6.2 Face drives avatar:**

- `avatar-face` — **Face → Avatar**: `mediapipe-face` `blendshapes` and `headRotation` (both exist) → VRM expressions via `@hackbuild/rig`.
- Effort: **S–M**.

**6.3 Presence:**

- `avatar-presence` — **Alive**: gaze, blink, breath, idle, mood. Uses `@hackbuild/presence`.
- Effort: **S**.

**6.4 Lip sync:**

- `lip-sync` — **Lip Sync** maps the **existing mouth outputs** of `bellows-speak`, `bellows-singer` and `bellows-vocal-keys` (`jaw`, `mouthOpen`, `lipRound`, `lipWidth`, `phoneme`; `voiceNodeShared.ts:16-27`) to VRM visemes.
- For any other audio, it uses `@hackbuild/lipsync`'s level mode.
- Rev. 1's proposed `voiceTiming` output is dropped.
- Effort: **S**.

**6.5 Look at and reach:**

- `look-at` — **Look At** (any object).
- `reach` — **Reach**.
- Uses `@hackbuild/ik`.
- Effort: **S**.

**6.6 Clips on avatars:**

- `clip-player` plus `@hackbuild/retarget` for BVH, VMD, VRMA and Mixamo.
- Effort: **M**.

**6.7 Body drives avatar:**

- `avatar-pose` — **Body → Avatar**: `mediapipe-pose` world landmarks → bones, using the spike's solver.
- Effort: **M–L**.

**6.8 Examples:**

- "Mirror Me": face and pose → avatar in an environment.
- "Talking Head": LLM → bellows-speak → lip sync → avatar.

### Phase 7: AI (~3 weeks; needs E2)

**Architecture,** per `AI_MODELS_PLAN_2026-11.md`:

- A `@hackbuild/models` hub inside `ai.worker.ts`, with LATCH's onnxruntime and transformers.js injected into `ortProvider`/`tjsProvider`, on the existing weight store.
- The Model Manager lists the new models through `modelInventory.ts`.
- GPU contention is handled the way that plan says: frame-aware skipping plus an app-level "AI busy" flag.

**7.1 Text to image:**

- `text-to-image` — **Text to Image**: `prompt`, `seed`, `trigger` → `texture`. Uses `@hackbuild/imagegen` (SD-Turbo / SDXL-Turbo).
- `requires: ['webgpu']`. The output texture goes through the existing worker → texture path.
- Effort: **M**.

**7.2 Stem separation:**

- `stem-split` — **Split Stems**: file → `vocals`, `drums`, `bass`, `other`. Uses `@hackbuild/stems`. Not real time; shows the speed.
- Effort: **M**.

**7.3 Audio to MIDI:**

- `audio-to-midi` — **Audio to MIDI**: file → `notes`, `file`. Uses `@hackbuild/notes` with **bundled** tfjs.
- Effort: **M**.

**7.4 Segment everything:**

- `segment-everything` — **Segment Everything**: FastSAM via `@hackbuild/vision`.
- Effort: **S–M**.

**7.5 Voices:**

- A Kokoro engine for `text-to-speech` and `bellows-speak` (`@hackbuild/speak`). This audio goes through the master, so it can be recorded.
- Moonshine plus voice detection with barge-in for `speech-recognition`.
- Additive controls only.
- Effort: **M**.

**7.6 Structured output:**

- `llm-json` — **LLM → JSON**: `@hackbuild/structured` with the existing chat engines.
- Effort: **S**.

**7.7 Characters:**

- `character-chat` — **Character**: Character Card V2/V3, memory, and mood and gesture tags that drive Phase 6.
- Effort: **M**.

**7.8 Agent:**

- `agent` — **Agent**: `@hackbuild/agent` with LATCH's `services/agentTools`. Destructive tools ask first.
- Effort: **M**.

**7.9 More chat backends:**

- Chrome Prompt API, wllama, and remote endpoints with the user's key (kept in browser storage, never in flows). Uses `@hackbuild/chat`.
- Effort: **S–M**.

**7.10 EEG:**

- `eeg-classify` — **EEG Classify**: `@hackbuild/biosignal` with `muse-eeg`.
- Effort: **M**.

### Phase 8: platform (larger)

**8.1 Subflows runtime:**

- Per `SUBFLOW_REBUILD_SPEC_2026-06-28.md` and the current delta in `SUBFLOW_RUNTIME_2026-11.md`.
- Then `replicator` — **Replicator** (TouchDesigner Replicator COMP, Pd `clone`).
- Effort: **L**.

**8.2 Timeline:**

- `timeline` — **Timeline**: keyed tracks with the E5 `curve` widget.
- Effort: **L**.

**8.3 Record motion:**

- Right-click a control → "Record motion": its movement loops through E12.
- Effort: **M**.

**8.4 Projection mapping:**

- `corner-pin`, `mesh-warp`, `edge-blend`, edited on the output surface inside output windows.
- Effort: **M–L**.

**8.5 Control from anywhere:**

- Exposed controls (in the flow after E4) are reachable as `/latch/<flow>/<node>/<control>` over CLASP.
- **Access:** only controls the person exposes, and off by default. CLASP relays are shared, so this is opt-in per flow, with CLASP's identity and crypto (`@clasp-to/crypto`) when available.
- Effort: **M**.

**8.6 Desktop native:**

- Run the CLASP bridge natively (**L**, with a security review).
- Syphon via `node-syphon`.
- NDI deferred.

---

## 6. What we won't build

- **Desktop app only:** native NDI, Spout and Syphon; capture cards; depth cameras; raw UDP outside the CLASP bridge.
- **Not at all:** VST hosting (WAM deferred), Python inside nodes, hardware frame-lock, HAP and NotchLC, lasers, 8K output on multiple GPUs.
- **Considered and deferred:**
  - TUIO: UDP, so through the bridge or desktop.
  - LTC timecode: no maintained browser decoder found.
  - Ableton Link: no browser path.

## 7. Order and milestones

| Milestone | Contents | Release | Rough time |
|---|---|---|---|
| M0 | **E0 render-target leak fix** (done on `node-parity`), shipped on its own as a patch | 1.5.2 | done |
| M1 | Phase 0 (rest) + Phase 1 | 1.6.0 | ~4 weeks |
| M2 | Phase 2 | 1.7.0 | ~2.5 weeks |
| M3 | Phase 3 + Phase 4 | 1.8.0 | ~4.5 weeks |
| M4 | Phase 5 + Phase 6 | 1.9.0 | ~5 weeks |
| M5 | Phase 7 | 1.10.0 | ~3 weeks |
| M6 | Phase 8 items as ready | — | ongoing |

**As shipped (2026-11-30):** no separate 1.5.2; E0 went out with **1.6.0** (PR #10), which carried
Phase 0, Phase 1, 2.1–2.3, Phase 3 and Phase 4 (less 4.6, skipped, and 4.8's later FFmpeg nodes).
**1.7.0** (PR #11) carried 5.1, 5.2 and the CONDUYT category. **2.4 MIDI and 2.5 Scheduler were
passed over** when work moved on to Phase 3; no reason was recorded, and both are still todo.
Releases are squash-merged "Release x.y.z (#n)" PRs; nothing after v1.5.0 is tagged.

The order follows the dependencies:

- E0 before feedback.
- E9 and E10 before windows and recording.
- E4 and E12 before presets, MIDI learn and OSC exposure.
- E11 before audio analysis.
- E1 before 3D and characters.
- E2 before AI.

## 8. Testing and verification

- **Unit tests:**
  - Every node has `node.test.ts`.
  - Services have tests with injected browser objects (the `@hackbuild/media` style).
  - Pure logic is tested directly: the pattern parser, homography, cue timing, memory caps, MIDI clock scheduling.
- **Guards:** the existing suite, plus the docs-staleness test (E6) and a delete-node leak test for every visual node (E0).
- **Real browser, every phase, in a Claude in Chrome tab:**
  - Drop, wire, play, stop and delete each new node.
  - Compile every effect.
  - Run each example.
  - Check phone-relevant nodes on a phone.
  - Electron: check every E3 permission path.
- **Performance:**
  - Effects under about 1 ms at 1080p.
  - Output surface and recorder: no synchronous read-back.
  - No per-frame allocations in executors.
  - Boot bundle measured before and after each phase. Heavy libraries stay lazy.

## 9. Risks and decisions for you

**Decisions, with the recommended default to build to unless told otherwise:**

1. **Order:** as in §7, and ship E0 as 1.5.2 when the maintainer chooses. **Default: yes.**
2. **Electron popups:** allow same-origin `window.open` for the output route only (2.2). **Default: yes,** scoped to that one URL, with no Node integration, and tested.
3. **Exposed controls and Control Panel layouts in the flow file** (E4a), with a one-time import of existing localStorage entries. **Default: yes.**
4. **Pose solver:** spike kalidokit against our own on `rig` + `ik`. **Default:** do the half-day spike, pick, and record why.
5. **Upstream changes in other repos** (hackbuild: the `bellowsjs` peer in lipsync and speak, vision's hackbuild-ui peer; CLASP: a whole-universe DMX address, the addressing doc; CONDUYT: the README version table). **Default: ask the maintainer first; never change another repo unasked.** Until then, work around them: pin installs with an npm `overrides` entry, and rate-limit DMX in the node.
6. **"Characters" palette category.** **Default: yes,** as a drop-in `registry/character/category.ts`.
7. **Route `video-player` audio through the master** (2.1). **Default: yes,** behind no setting, because the video's sound plays the same and can now be recorded and mixed.
8. **Screen capture in the desktop app** (E3). **Decided 2026-11-29: our own picker** (screens and windows with thumbnails over the existing chooser IPC), not the macOS-15-only system picker and not off.
9. **Running in the background** (E10). Maintainer asked for the right pattern, efficient by default. **Decided 2026-11-29:** hidden flows pause unless something holds the engine awake: output windows, recorders and schedules hold it automatically, and a per-flow "Keep running when hidden" flag (off by default, saved with the flow) covers installations whose output isn't on screen. No prompt on every Play. The main desktop window keeps default throttling because the worker clock covers it.

**Risks:**

- **three.js upgrade:** low per the migration notes; the TSL path gets a specific check.
- **Licences:** avoid AGPL (Strudel) and Prosperity (lygia). E14 makes notices complete.
- **Security:**
  - `audio-code`, `agent` and the global `store` scope go through `flowTrust` and code-node consent.
  - The Electron popup and permission changes are reviewed.
  - CLASP control exposure is opt-in.
- **GPU memory:** frame-delay rings, splats and image models alongside WebLLM. The Model Manager's fit labels and the frame-delay cap cover them.
- **Permissions on iOS and Safari:** actions and badges explain them.
- **Bundle size:** lazy adapters, measured per phase.

## 10. Notes for whoever implements this

- **Checking in a real browser:**
  - The dev server (`npm run dev`, port 5173) serves modules from the project root, so `await import('/src/renderer/...')` works in a Claude in Chrome tab.
  - **After hot updates, Vite imports edited modules with a `?t=` timestamp.** A plain import then gets a *second copy* of the module, with its own singletons (renderer, engine), and empty results.
    - Find the URL the app loaded with `performance.getEntriesByType('resource')` and import that, or reload the page with no edits pending.
    - Pinia stores still match either way, because they're keyed by store id.
- **The engine pauses when the tab is hidden** (bug 2), so keep the tab in front during checks; a screenshot brings it forward.
- **Building flows from a script:** `flowsStore.addEdge(source, sourceHandle, target, targetHandle)` takes positional arguments, and node types live in `node.data.nodeType`.
- **Delete test flows afterwards** with `flowStorage.delete(id)` (`services/database.ts`) **and** `flowsStore.deleteFlow(id)`. The store call alone leaves the flow saved, and it comes back on reload. Deleting the flow in the same evaluated script can also lose that script's result ("Promise was collected"), so clean up in a separate call.

## 11. Tracking

Current status of everything below: `STATUS_2026-12-03.md`.


| # | Item | Nodes / features | Phase | Status |
|---|---|---|---|---|
| E0 | Render-target leak | GC by prefix, delete test | 0 (M0) | **done** |
| E2 | hackbuild upgrades | `@hackbuild/models` 0.2.3, `weights` 0.1.3, `ai-env` 0.1.2; `meyda` removed | 0 | **done** |
| E14 | Licence notices | `THIRD_PARTY_LICENSES.txt`, Settings → About (linked from Help), licence allow-list in the build | 0 | **done** |
| E6 | Docs generator | `npm run docs:nodes`, staleness test; all 280 nodes documented | 0 | **done** |
| E7 | Pointer / iMouse | `services/input/pointer.ts`, Shadertoy `iMouse`, example Touch the Light | 0 | **done** |
| E8 | Effect schema | `select`/`bool`/`color[]` uniforms, `generator`, `passes`, `services/visual/fx/` | 0 | **done** |
| E3 | Capabilities | 9 keys + requirements; Electron window-management, HID chooser, screen chooser | 0 | **done** |
| E9 | Output surface | `services/output/surface.ts`, GPU blit, preview + Control Panel read it | 0 | **done** |
| E10 | Frame driver | keep-awake holds, worker clock, `tick()`, per-flow Keep running when hidden | 0 | **done** |
| E5 | Widgets + actions | `button`, `gradient`, `curve`, `image`; `NodeSpec.actions` | 0 | **done** |
| E4 | Control Panel | exposed controls and layouts in the flow; `performance` field (Constant first) | 0 | **done** |
| E11–E13 | Audio tap, override layer, error events (all done) | moved to the phases that first need them: E12 with Phase 2 (presets, MIDI learn), E11 with Phase 3 (audio analysis), E13 with Phase 4 (Catch Errors) | 2–4 | moved |
| E1 | three 0.187 | visual smoke of 3D and shader examples | 0 | **done** |
| 1.1 | Feedback and delay | `feedback`, `frame-delay`; example Echo Tunnel | 1 | **done** |
| 1.2 | Texture pack | 17 `image-fx-*` (crop, tile, mirror, lens, levels, threshold, luma-key, color-map, emboss, normal-map, edges, glow, zoom-blur, tilt-shift, painterly, crt, film-grain) + `image-fx-pixel-sort`, blend modes, `noise-texture`, `gradient-texture`, `shape-texture`, `test-pattern`, `analyze-image`, `pixel-at` | 1 | **done** |
| 1.3 | Inputs | `pointer`, `device-motion`, `screen-capture`, `clock`, `location`, keep-awake | 1 | **done** |
| 1.4 | Control | `random` kinds + `index`, `counter` step input, `changed` deadband, `chance`, `repeat`, `histogram`, `cue-list` | 1 | **done** |
| 1.5 | Docs | update all docs, move agent-only notes to their own folder, generated public LLM reference | 1 | **done** |
| 2.1 | Recording | `record-video` (incl. PNG sequence), `record-audio`, Main Output record, video-player audio routing | 2 | **done** |
| 2.2 | Output | `output-window`, fullscreen, perform mode, Electron popup policy | 2 | **done** |
| 2.3 | Presets | node presets, scenes, morph, `scene-morph` | 2 | **done** |
| 2.4 | MIDI | Messages select, `midi-output` messages, `midi-clock`, `midi-file-player`, `midi-file-recorder`, learn and key mapping | 2 | done (1.8.0 + `release-1.8.1`) |
| 2.5 | Scheduler | `schedule` | 2 | **done** (1.8.0) |
| 3.x | Audio | `mixer`, `panner-3d`, `audio-noise`, `audio-player` sampler features, `looper`, `sfz-instrument`, `audio-analyzer` attack/release, `audio-features`, `loudness`, `key-detect`, `note-pattern`, offline render, `audio-code` | 3 | done (3.1–3.7 + E11); audited 2026-11-30, 14 fixes (`docs/agents/AUDIT_2026-11-30_PHASE3-4.1.md`) |
| 4.x | Data and show | `csv`, `xml`, `yaml`, `html-select`, `split`, `join`, `batch`, `file-open`, `file-save`, `store`, `catch-errors`, `dmx-out`, osc via bridge, `conduyt-board`, `stream-deck` | 4 | 4.1–4.5, 4.7 done; 4.8 first nodes done; 4.6 skipped (maintainer) |
| 4.8 | FFmpeg | new `ffmpeg` category (wasm): convert, trim, extract audio/frames, frames-to-video, gif, probe, raw command; licence (x264 is GPL) and ~30 MB loading checked first | 4 | convert, trim, probe, gif **done** (GPL core, maintainer 2026-11-30); extract audio is Convert's MP3/WAV; extract frames and frames-to-video **done** (2026-12-07); a raw command node not built |
| 5.x | 3D | render-3d effects, `environment-3d`, camera modes, `clip-player`, formats, `line-3d`, `text-3d`, `lathe-3d`, `heightfield-3d`, `pick-3d`, `particles-3d`, `depth-mesh-3d`, `splat-3d`, `physics-world`, `physics-body`, WebXR | 5 | 5.1–5.12 **done** (5.1–5.8 in 1.10.0; 5.9–5.10 in 1.15.0; 5.11 in 1.16.0; 5.12 in 1.17.0) |
| 6.x | Characters | `avatar`, `avatar-face`, `avatar-presence`, `lip-sync`, `look-at`, `reach`, clips, `avatar-pose`, examples | 6 | **done** (1.10.0): all of 6.1–6.8 |
| 7.x | AI | `text-to-image`, `stem-split`, `audio-to-midi`, `segment-everything`, voices, `llm-json`, `character-chat`, `agent`, chat backends, `eeg-classify` | 7 | 7.1–7.7, 7.9 **done** (7.7 Character and Speech Actions in 1.11.0); 7.8, 7.10 deferred |
| 8.x | Platform | subflows + `replicator`, `timeline`, record motion, projection mapping, control over CLASP, desktop bridge, Syphon | 8 | 8.1–8.4 **done** (1.9.0–1.10.0); 8.5, 8.6 deferred |
