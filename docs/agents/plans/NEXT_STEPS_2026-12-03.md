# Next steps (written 2026-12-03, for the sessions after it)

The plan of record stays `ROADMAP_2026-12.md` (decisions in §6). This file orders the work that is
ready now, after the 2026-12-03 audits. Current status of every plan and parity:
`STATUS_2026-12-03.md`. Findings: `AUDIT_2026-12-02_1.10.0.md` (#1–19) and
`AUDIT_2026-12-03_full-sweep.md` (#1–23). Refactor detail: `REFACTOR_PLAN_2026-12.md`.

## Decisions taken 2026-12-03 (maintainer)

| # | Decision |
|---|---|
| 28 | **Credentials in your own exports: the person may include them.** The ask before Copy/Export stays (decision 18); it lists what it found and lets them include all, none, or some. Player links still never carry them (8′c) unless the maintainer says otherwise. |
| 29 | **Other sites may frame latch.design.** No `frame-ancestors`/`X-Frame-Options`. A web CSP is optional, later, and must not restrict framing. |
| 30 | **Pin runtime code downloaded from CDNs by SHA-256; don't self-host it.** Closes the MediaPipe self-hosting question (audit 1.10.0 #6; sweep #22). |
| 31 | **Break up the large files** per `REFACTOR_PLAN_2026-12.md`: separation of concerns, reuse, parity. |

## Release mapping

- **1.10.1** = `post-1.10.0` as it is (36 commits on main; gates green; cold-reviewed). Ships on the
  maintainer's word: push, PR "Release 1.10.1" (bump version + CHANGELOG first, as for 1.10.0), squash-
  merge (deploys latch.design), tag `v1.10.1`. Then close Dependabot #18 (its set is in) and fast-
  forward `toolchain-router5` (vue-router 5) onto main for the next release.
- **1.10.2**: W1, W2, W3 (hardening and data integrity). If 1.10.1 hasn't shipped when they're done,
  ask whether to fold them in.
- **1.11.0**: W5's characters/AI items, vue-router 5, refactor steps that are done.

## W1. Credentials in exports: show what, let the person choose (S)

Today (verified 2026-12-03): every Copy/Export path (tab menu, flow library, Export all, Copy) goes
through `services/security/exportSecrets.ts`, whose modal `components/modals/ExportSecretsModal.vue`
offers Cancel / "Leave them out" (default) / "Include them". "Include" keeps password fields and
credentials in text (`exportFlow(id, { secrets: 'keep' })`); "leave out" blanks password fields
(`replaceDocSecrets`) and cuts credentials out of text (`scrubDocTextSecrets`, `utils/secretControls.ts`).
Gaps:
1. The modal says only a count, in password-field words ("fields are empty in the copy"); since
   2026-12-03 it also counts credentials found in text (a login in a URL, `api_key=`, webhooks, an
   `Authorization` header), which are *cut from* a value, not emptied.
2. All or nothing.
Build: a `listDocSecrets(doc)` beside `countDocSecrets` returning `{ nodeLabel, controlLabel, kind:
'field' | 'in text', preview }` (preview masked, e.g. `https://api…/v1?api_key=•••`); the modal lists them
with a checkbox each (all unchecked = leave out, the default; "Include all" shortcut), and export takes
the chosen set (`secrets: { keep: Set<key> }`). Wording for both kinds. Tests: list and per-item export
for password fields, URL logins, query keys, headers; templates (`{{token}}`) not listed. Chrome check:
an HTTP node with `https://user:pass@host/?api_key=x` and an MQTT password; export with each choice and
read the file. Keep: player links strip everything; agent reads mask everything.

## W2. Pin downloaded runtime code by SHA-256 (M)

Pattern to generalize: `services/media/ffmpeg.ts:22-66` (pin table with size + SHA-256, fetch, verify,
blob URL). Build `services/security/pinnedFetch.ts` from it, then:

| Code | Loaded at | Today | How to pin |
|---|---|---|---|
| MediaPipe vision + audio WASM (0.10.35) | `services/ai/MediaPipeService.ts` (`FilesetResolver.forVisionTasks/forAudioTasks` on jsdelivr) | version only | Build the `WasmFileset` yourself (`{ wasmLoaderPath, wasmBinaryPath }`) from verified blob URLs; pin the SIMD files (and the non-SIMD pair if MediaPipe still picks it). Hashes from `node_modules/@mediapipe/tasks-*/wasm/` (jsdelivr serves the npm files); a test recomputes them, like the existing version-pin test |
| onnxruntime-web 1.31.0-dev build | `services/ai/ai.worker.ts:64` (`ort.env.wasm.wasmPaths` → jsdelivr) | version only | `wasmPaths` as `{ mjs, wasm }` blob URLs after verifying; hashes from `node_modules/onnxruntime-web/dist/` (same version); pin the variant(s) ORT loads (jsep for WebGPU, plain SIMD threaded). Worker: no dynamic `import()` |
| transformers 3.5.1 `dist/` (Kokoro's runtime) | `services/ai/kokoro.ts` | version only (kokoro-js itself is pinned) | Not in node_modules (LATCH has 4.3.2): fetching the files once to hash them is part of this approved task; name the files and sizes when doing it |
| EmulatorJS 4.2.3 | `services/emulation/emulatorjs.ts` (loader.js as a script) | version only | Research: EmulatorJS loads `emulator.min.js/css` and per-system cores itself. If its `EJS_paths` override works, give it verified blob URLs for the loader and emulator scripts (cores: pin those `coreMap` uses, or document the gap) |
| WebLLM model libraries (`.wasm` compiled kernels) | `@mlc-ai/web-llm` via `@hackbuild/chat` (prebuilt app config → GitHub `binary-mlc-llm-libs`) | unpinned | Research whether web-llm accepts an integrity for `model_lib`; else fetch + verify + blob URL through the app config |
| `@hackbuild/*` default CDN loaders | inside the packages: pdf.js, mammoth, jszip, wllama, esm.sh transformers/ORT | unknown if reached | Audit which LATCH reaches (Retrieve / Vector Memory document ingestion is the likely one); point each at a pinned load or a bundled copy. The desktop CSP (`src/main/protocol.ts:99`) lists what desktop allows today: anything not there is either unused or already broken on desktop |
Already pinned: FFmpeg core, kokoro-js, model weights through `@hackbuild/weights` (`weightCache.ts`),
Silero VAD, htdemucs, Basic Pitch. Model files (ONNX/MediaPipe `.task`) are data: optional, later.
Done when: every script/WASM fetched at run time is verified before it runs (a mismatch shows a clear
error on the node, never runs), tests recompute local hashes, and each path is checked in Chrome
(MediaPipe detection, the AI worker on WebGPU and WASM, Kokoro speaking, the emulator booting, a WebLLM
model loading).

## W3. Data integrity (M–L)

1. **Fresh ids for imported nodes** (sweep #16; re-import moves the Control Panel to the copy): when any
   imported node id collides with a node already open, give every node of the imported flows a new id
   and remap: edges (source/target and edge ids), `controlPanel.exposed[].nodeId`, `layout[].nodeId`
   (tile keys via `tileNodeId`), `scenes[].values` keys, `bindings[].nodeId`, `motions[].nodeId`,
   Subflow instances' parameter values and any node data that names node ids (search the registry for
   controls holding node ids before writing the remap). Golden test: re-import a flow with a panel,
   scenes, bindings and a subflow; the original is unchanged. Pairs with REFACTOR 3.3 (flow-aware
   Control Panel entries).
2. **Undo** (sweep #17): one recorded write path for flow changes (scene recall, preset apply, engine
   write-backs, subflow wire pruning recorded in the flow it changes); undo restores only what it
   recorded.
3. **Races** (sweep #18): flow switch saving another flow's connections (`usePersistence.ts` ≈ 468-490,
   key the load to the flow id); a cross-tab "saved" during this tab's save; an autosave landing after
   a delete. Each with a test that forces the order.
4. **Dirty mode** (sweep #19): decide with the maintainer to finish (fix wire add/remove between
   unchanged pure nodes, turn it on behind a golden-equivalence test) or delete it.

## W4. Refactor (per `REFACTOR_PLAN_2026-12.md`)

Start with the shared pieces (§2), then `flows.ts` (3.1) and the Control Panel store (3.3), engine (3.2),
EditorView (3.4), ControlPanelView (3.5), `executors/clasp.ts` (3.6). One file per change, behaviour
unchanged, characterization tests first, a cold review each.

## W5. Features (plan of record order)

1. **7.7 Character** (`character-chat`: Character Card V2/V3, memory via `@hackbuild/memory`/`converse`,
   mood/gesture tags driving Phase 6) and **`speech-actions`** (`@hackbuild/act`) with a Talking Head
   example: 1.11.0.
2. **5.9 Depth to 3D** (`depth-mesh-3d`, `@hackbuild/depth-mesh`), then **5.10 Gaussian Splat** (Spark);
   5.11 Physics (Rapier) and 5.12 WebXR (L each) after.
3. 4.8 FFmpeg extract audio/frames and frames to video; Noise Reduction / Voice Gate (`@hackbuild/audio-dsp`).

## W6. Maintenance

- vue-router 5 (`toolchain-router5`, built and gated) after 1.10.1; then TypeScript 6/7 with vue-tsc 3.
- Tests for the 58 nodes no test names (OpenCV family, bellows effects, CLASP nodes, image FX).
- The 46 lint warnings in tests, then `--max-warnings 0` in `lint:check`.
- Electron auto-update once desktop releases publish (Apple's agreement first).

## Waiting on the maintainer

Ship 1.10.1; Apple's agreement + "Re-run failed jobs" on the v1.10.0 release (desktop is on 1.5.0);
kiosk mode with K1; DMX over Web Serial; the player on its own origin; Live2D (Cubism licence); a reach
prompt for code-free imports that use camera/mic/network and not auto-running an import while playing
(sweep #21); dirty mode (W3.4); subflow parameter presets/scenes and subflow agent tools; CONDUYT upstream
note; hardware hand tests (CONDUYT, BLE D6/D8, Stream Deck R6); G1 on Windows/Linux GPUs.
