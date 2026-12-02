# LATCH — Session Handoff Log

Running log of work sessions, newest first. Each entry: what changed, current state,
and what's open. Detailed analysis lives in the dated docs under `docs/` (esp.
`NODE_LIBRARY_REVIEW_2026-06-18.md` and `AUDIT_2026-06-16.md`).

---

## 2026-12-04 (end): 1.10.0 shipped

Maintainer: "check if its good, ship everything into main".
- **One release, 1.10.0** (decision 16's precedent): what was planned as 1.10, 1.11, 1.12, the Vite 8
  toolchain and 1.13 (G1), in that order on `release-1.10.0` (pushed). Checked first: gates on Vite 8
  (441 files, 4,612 tests; a full run under load flaked 4 timing tests, all green alone and on a clean
  rerun), `build:web`, and the production build in Chrome (`vite preview`): no console errors, a
  30-node template plays, the AI worker segments an image.
- PR #17 green (CI, all five Electron builds, Netlify preview on Node 24), squash-merged as 1341ace
  "Release 1.10.0 (#17)" (tree identical), annotated tag `v1.10.0` pushed (release workflow running;
  macOS notarization still needs Apple's agreement). latch.design served it within minutes: "All
  Categories (394)", no console errors on a fresh load (read-only).
- Local branches `release-1.10`…`release-1.13`, `toolchain-vite8*`, `spike-g1` are all in main now
  (or superseded); kept, not deleted. Main checkout still on `release-1.12` (the dev server on :5173
  runs Vite 5 there): `git switch main && git pull && npm ci` when convenient.
- **Open (the maintainer's):** presets/scenes for subflow parameters; subflow agent tools; K1/kiosk;
  G1 on Windows/Linux GPUs and the packaged app; Apple's developer agreement; Dependabot #16.

## 2026-12-04 (late night): "do whatever you think is best": 7.4, fixes, G1 into 1.13, Vite 8 rebased

Decisions taken under the maintainer's delegation are roadmap §6 rows 23–27; nothing pushed, merged
or tagged; no security widening (TSL not taken; no auto-connect).
- **7.4 done without FastSAM** (989ac40): **Segment Everything** on SlimSAM (Apache-2.0, Segment
  Anything's model): grid prompts on one embedding, SAM's scores, NMS, label map + whole-mask bitsets,
  list shaped like detections. Real model in Chrome: 4 shapes + background found, ~4 s fresh / 1.6 s
  settings-only on an M1 (WebGPU). Also fixed: two Segment nodes shared one cached embedding.
- **Connection edits apply live** (83c8dbd) for MQTT/WebSocket/OSC/HTTP/CLASP; BLE family not.
- **R7** Store values deleted with their flow (f865908); **R5** PNG zips streamed (c8d7c65).
- **Third cold review** of all that: 7 findings, 6 fixed (cd0cea7), 1 kept (table in the 1.12 audit).
  392 nodes; gates OK (439 files, 4,596 tests); `vite build` OK.
- **`release-1.13`** (local, rebased on 1.12): G1 GPU Particles + Points 3D from the spike, WGSL only,
  394 nodes; gates OK. Not yet cold-reviewed; Windows/Linux GPUs and the packaged app unchecked.
- **`toolchain-vite8-1.12`** (local): the Vite 8 / vitest 5 / happy-dom 21 commit on 1.12, plus three
  newer tests fitted to it (a mock class must be a function for `new`; no `window.confirm` in
  happy-dom 21; a busy check needs a pending promise). Gates OK, `vite build` OK (6.5 s vs 57 s).
  Old `toolchain-vite8` and `spike-g1` left as they were.
- Worktrees in the session scratchpad: `wt-113` (release-1.13), `wt-tool12` (toolchain-vite8-1.12),
  and an older `wt-tool` (toolchain-vite8); `git worktree prune` after the scratchpad is cleared.
- **Waiting on the maintainer:** the word to ship 1.10 → 1.11 → 1.12 (then the toolchain, then 1.13);
  presets/scenes for subflow parameters (import guard); subflow agent tools; K1 with the kiosk
  decision; G1 on Windows/Linux and in the packaged app; anything in §6 23–27 to overturn.
- **1.13 cold review done** (on `release-1.13`, `AUDIT_2026-12-04_1.13.md`): 6 findings, all fixed
  (Points 3D GL-buffer leak on count changes, lost-device rebuild loop for a hanging custom kernel,
  error scopes, version repeats); checked in Chrome from the worktree (200k–500k particles, 60 fps).
- **Nothing autonomous left.** Everything above waits on the maintainer.

## 2026-12-04 (night): follow-up audit of the review fixes

- Own audit of the second review's fixes and the filter/subflow previews. **Fix 6 was incomplete**
  (an emptied number field stored `undefined`, which the engine passed over the control's default;
  the field also refilled mid-typing). Fixed: `ExecutionEngine` skips unset values; `ControlRenderer`
  unsets on blur only and shows what applies. Filter curve clamps Q like the executor. Details in
  `AUDIT_2026-12-02_1.12.md` ("Follow-up audit"). Gates OK (4,567 tests); checked in the app.
- Nothing autonomous left; the maintainer's list below is unchanged. No continuation scheduled.

## 2026-12-04 (evening): second 1.12 review, fixed; nothing autonomous left

- One cold reviewer over `5ee1f4e..release-1.12`; 8 findings, all verified; 7 fixed with tests, Gain's
  binding range kept and noted (table in `AUDIT_2026-12-02_1.12.md`, "Second cold review"). Notable
  behaviour change: an emptied number field now goes back to the control's default (it set 0).
- **1.12 is reviewed twice and green: it waits on the maintainer's word**, like everything else left:
  7.4 FastSAM (AGPL); shipping 1.10 → 1.11 → 1.12; G1 (ship? release? WGSL-only or TSL?); other
  protocols' `reconfigure` + auto-connecting never-connected connections; presets/scenes for subflow
  parameters (import guard); subflow agent tools; `toolchain-vite8` order; K1 with the kiosk decision.
- No continuation scheduled: there's nothing left to do without one of those answers.

## 2026-12-04 (afternoon): WebMCP phase 4; the maintainer's list

- **2785c63.** `AgentToolRegistry.execute` fingerprints the open flow's nodes (data + position)
  before/after each successful editing call: changed/new ids → `agent.markTouched` (BaseNode
  `.agent-touched` glow, 4 s, reduced-motion aware; memory only) and the audit entry's
  `nodeIds`/`flowId` → **Show** in the robot menu (`ui.requestFocusNode`). Undo depth 100 in Ask/Edit,
  20 otherwise (`HISTORY_STEPS`; a mode restored from sessionStorage keeps 20 until changed). User docs:
  "Seeing what an agent did" in `docs/AGENT_ACCESS.md`. No tool or permission changed; agent access
  stayed off in the browser (glow checked via the store).
- Not done, recorded in `WEBMCP_PLAN.md`: the toolchange-aware tool set (spec event unsettled), subflow
  tools (new editing tools: ask the maintainer).
- **Waiting on the maintainer (all of it):** 7.4 FastSAM (AGPL); ship 1.12 (and 1.10/1.11 under it);
  G1 (ship? which release? WGSL only or TSL?); other protocols' `reconfigure` and auto-connecting
  never-connected connections; presets/scenes for subflow parameters (import guard); subflow agent
  tools; `toolchain-vite8` order; K1 with the kiosk decision.
- **Next (autonomous):** one cold reviewer over `5ee1f4e..release-1.12` (what 1.12 gained since its
  review), fix what's real, then stop and report.

## 2026-12-04 (noon): subflow instance parameters

- **0e887fd, spec phase 6.** Each Number/String/Boolean input port is a `_dynamicControls` entry on
  every Subflow/Replicator node (id = port id; `subflowParamControls` in `stores/flows.ts`, default =
  the subflow's Default). `expandGraph` gives each Subflow Input copy `_instanceValue`; the executor
  takes wire → instance value → Default. Unset changes nothing for old flows (no migration). Default
  is in `subflowPortsSignature` now. `subflowDefault` → `utils/subflowDefault.ts` (leaf; the store
  imports it).
- BaseNode: **a control with a same-id input port hides while that port is wired** (all nodes; June
  audit P2). PropertiesPanel shows `_dynamicControls` (Shader uniforms too).
- Verified in the app: two instances → 11 / 42; live edit → 100; wired Constant wins (8) and hides it.
- **For the maintainer:** presets and scenes don't capture these: `presetValues`/`safeSceneRow`
  (the R1 import guard) only know a type's static controls; widening them to node-declared controls
  is a security call.
- **Next:** WebMCP phase 4 (`plans/WEBMCP_PLAN.md`): highlight agent changes, flow-dependent tools.

## 2026-12-04 (late morning): subflows in the palette; filter curves

- Subflow **navigation (spec phase 3) had already shipped in 1.9.0** (`SubflowBreadcrumb.vue`, Back,
  Esc, double-click, Ctrl+E); the roadmap table was stale (fixed).
- **cb2b1a7, phase 4 reuse + previews:** the palette's Subflows section lists your subflows with a
  `FlowPreview` thumbnail and port count; drag or tap gives a Subflow node already running it (the ui
  store's add/drop queue now carries starting `data`). The open subflow and its parents aren't offered.
  `SubflowPreview.vue` (a `NODE_PREVIEWS` entry) puts the thumbnail on Subflow and Replicator nodes.
- **Filter / SVF Filter response curves:** `utils/biquadResponse.ts` (Web Audio biquad formulas, Q in
  dB for LP/HP), equal to Chrome's `getFrequencyResponse` to 0.0001 dB; `FilterResponsePreview.vue`.
  June's Phase 5 list is closed.
- Scratch-flow check pattern that works: build via stores, the real Play button, delete with
  `usePersistence().deleteFlow`. Edits to `src` trigger a Vite reload that kills an in-flight
  `javascript_tool` call ("Promise was collected"): reload first, then build.
- **Next:** subflow phase 6, instance parameters (`SUBFLOW_REBUILD_SPEC`; read it first).

## 2026-12-04 (mid-morning): June's Phase 5 leftovers, D5

- **45dc2f7.** Checked each against the code first: Ramp *is* the phasor (tagged `phasor~`), Edge and
  Feedback exist, Blur's Passes is honoured, audio nodes already had wet/feedback/Q/ratio inputs,
  Duck is the sidechain. Done here: **Material 3D Color/Emissive/Emissive Intensity and all four
  lights' Color as inputs** (`wiredColorHex` in `registry/3d/shared.ts`: [r,g,b] 0–1 or 0–255,
  {r,g,b}, hex); **LFO Phase output**; the dead `lfoExecutor` in `executors/input.ts` removed (the
  tests now run the real one); **Gain labelled ×** with a 0–4 slider (left linear on purpose:
  envelopes/tremolo need it; no saved-meaning change, no migration).
- **D5 closed:** `setParam` already diffed; TTS's Kokoro volume (every frame), Mixer master and Video
  Player's routed volume (read-back compares) now use it. `tests/unit/registry/audio-param-writes.test.ts`
  fails on any node assigning a Tone param `.value` directly.
- Left of June's list: a response curve on Filter / SVF Filter (Parametric EQ has one: `EQEditor.vue`).
- Roadmap §3 #11 (label rename undo) was already fixed. **Next:** subflow phase 3 (navigation /
  breadcrumbs, previews) per `SUBFLOW_REBUILD_SPEC`.

## 2026-12-04 (morning): G1 spike

- **faa81c8** (release-1.12): `plans/G1_BUFFERS_GPU_COMPUTE_2026-12.md`, written from measurements in
  Chrome (M1): compute + readback into WebGL is 2.5 ms/frame at 100k synchronously; a WebGPU canvas
  copies into a WebGL texture in 0.01 ms at 1080p, so **the texture-bridge blocker is crossable**.
  Decision: Route A (compute on WebGPU, draw in the WebGL scene) first; Route B (all-WebGPU layer) later.
- **2dc555e on local branch `spike-g1`** (off release-1.12, not merged): `buffer` port type, GPU
  Particles, Points 3D, `services/gpu/compute.ts`. **1M particles at 60 fps** in the real app via
  double-buffered readback. Spike result and the maintainer's calls (ship? which release? chains;
  TSL = code-running; other GPUs/Electron) at the end of the G1 note.
- Agent access was off in the tab; flows were built through the stores instead (not switched on).
- Scratch flows: `flowsStore.deleteFlow` doesn't remove the saved copy; use
  `usePersistence().deleteFlow(id)`.

## 2026-12-04 (early): 7.9 finished; the 1.12 cold review

- **d63b3cf**: Caption Image and Vision-Language-Action have an Engine (On this device, default; Your
  endpoint) + Endpoint connection; the picture goes through the AI Endpoint handle's `ask`.
  `runModelInference`/`imageForInference` take `remote` (skip local-model checks, same result/done/
  error contract, one request in flight). `ModelRequirement.when` → the derived Model select's `when`.
  Verified in Chrome through the real broker against the local stand-in (key only in the auth header).
  Phase 7 is done except 7.4 (FastSAM, AGPL: the maintainer's call).
- **Cold review of `release-1.11..release-1.12` done, fixed in 5ee1f4e** (table in
  `AUDIT_2026-12-02_1.12.md`). Biggest: E1's Received pulsed on consecutive frames, so trigger
  inputs counted a burst once; now a low frame follows every pulse (Every message = one every other
  frame). Edited AI Endpoints apply without reload (`reconfigure`). Endpoint/stems/MIDI requests
  stop on Stop. Key handling, CSP, pins: fine.
- **For the maintainer:** (a) 7.4 FastSAM (AGPL); (b) other protocols' adapters still keep their
  first config until reload (MQTT broker URL…), and nodes don't connect a never-connected
  connection: both pre-existing, both change behaviour for every protocol; (c) **1.12 is ready for
  Prepare on your word** (stacked on local 1.10 + 1.11; `toolchain-vite8` still waits on the order).
- **Next (autonomous):** G1 spike, buffers and GPU compute (roadmap "From the comparison review"):
  a design note first in `docs/agents/plans/`, then a prototype on a local `spike-g1` branch off
  release-1.12.

## 2026-12-04 (small hours): 7.2 Split Stems, 7.3 Audio to MIDI

- **d911e16 + 0e9a640, 7.2 `stem-split` "Split Stems"** (391 nodes now): htdemucs via `@hackbuild/stems`
  0.1.7 in `ai.worker.ts` (`handleStems`, generative lane), pinned + SHA-256 through the weight store
  (fast 166 MB fp16 / best 316 MB). **The session must be built with `graphOptimizationLevel:
  'disabled'`**: at basic/all it dies with std::bad_alloc (Chrome and Node alike). WebGPU first, WASM
  fallback. Node outputs four stable `Tone.Gain`s fed by per-stem players (rewire-safe), Speed (×
  real time). Chrome: ~6 s per 7.8 s segment once cached; stems sum back to the mix (err 0.001).
  Unchecked: StemSplitio's export terms (weights MIT); a full-length song's memory on a small laptop.
- **0e9a640, 7.3 `audio-to-midi`**: Basic Pitch from **Spotify's own ONNX export** (nmp.onnx, 230 KB,
  Apache-2.0, pinned to basic-pitch fa5997a + SHA-256) on the worker's ort, *not* bundled tfjs as the
  parity plan said (same model, no second runtime). Output names per Basic Pitch's inference.py (:1
  notes, :2 onsets). `@hackbuild/notes` 0.1.6 decodes/refines, drums + tempo on audio-dsp's wasm
  (`?url`, own asset). Tempo = `estimateTempo` first (grid-fit drifted to 122 on a 120 test). Gives
  notes/drums arrays + a .mid added to files (id on **File**) and/or downloaded. **MIDI File Player
  gained a File input** (wins over its controls). Chrome: test melody → exact notes, 120 BPM. The drum
  finder fires on every attack of non-drum audio (153 hits in Glass Cloud), so Listen for defaults to
  Notes; worth raising with hackbuild (a sensitivity/gate option on `drumNotes`).
- **Build trap:** `ai.worker.ts` builds as one IIFE: no dynamic `import()` in it (Rollup refuses to
  code-split). Gates don't run `vite build`; run it after worker changes.
- **Next:** 7.9's remainder: the AI Endpoint for **Image Captioning / Vision-Language** (only LLM's
  Image input uses it so far); then the single cold review of 1.12. **7.4 FastSAM waits on the
  maintainer** (AGPL upstream).

## 2026-12-03 (night): 7.9 LLM engines

- **fc99eb9 7.9**: LLM and LLM → JSON have an Engine: This GPU (WebLLM), Chrome's built-in (Prompt API,
  `@hackbuild/chat/prompt-api`), Your endpoint, a new **AI Endpoint** connection type
  (`adapters/AiEndpointAdapter.ts`, `protocols/ai-endpoint`): OpenAI-style (Ollama, llama-server, LM
  Studio, vLLM) or Anthropic. Key = the connection's password field, same storage and redaction as
  MQTT's password (that's the plan's "browser storage, never in flows"); handle exposes stream/ask
  only; errors scrubbed of the key. LLM's **Image** input → the endpoint's vision model (Janus-Pro 7B
  on llama-server, gemma4:e4b, qwen3.5:9b). Runs in `services/ai/chatRuns.ts`; engine plumbing in
  `engine/executors/chatEngines.ts`. LLM nodes no longer `requires: ['webgpu']`. Verified in Chrome
  against a local OpenAI-style stand-in (stream, image_url, json_schema, auth header); no real Ollama
  on this machine. **Deferred:** wllama (GGUF in the tab), Anthropic images.
- Note for Ollama users: start it with `OLLAMA_ORIGINS` set to LATCH's origin (CORS), as the
  connection's URL field says.
- **Next, 7.2 stems**: `@hackbuild/stems` 0.1.7 = htdemucs ONNX (StemSplitio/htdemucs-onnx pinned,
  fp16 166 MB, MIT; the export's own terms unchecked), onnxruntime-web → fits ai.worker (ort is there);
  a node taking an audio file, giving four stems as audio. **7.3 audio to MIDI**: `@hackbuild/notes`
  0.1.6 = Basic Pitch (Apache-2.0) on **tfjs 3.21**, which LATCH doesn't have: add tfjs (lazy chunk)
  or look for Basic Pitch's ONNX export (nmp.onnx) on ort. Neither run in a browser by hackbuild.
  7.4 FastSAM: ask the maintainer (AGPL upstream).

## 2026-12-03 (evening): hackbuild's new releases; E1 and P1 done

- **f2d5899**: the maintainer had another agent add Janus-Pro, Gemma 4 and Qwen 3.5 to hackbuild
  (vision/imagegen 0.3.0, models 0.2.5; real runs on an Apple M1 in browser-ai's CHANGELOG). LATCH
  follows those records: Qwen 3.5 0.8B on WebLLM is **q4f32** (q4f16 answered nonsense, measured);
  Qwen 3.5 vision is the **-ONNX-OPT** export, GPU only, pictures capped at **768 px** (tokens by
  area); Qwen 3.5 2B and **Janus-Pro 1B read pictures** too (Captioning, Vision-Language; janus branch
  in ai.worker); Janus drawing has one rung (needs shader-f16) and a **Progress** output. Janus-Pro 7B,
  Gemma 4 E4B, Qwen 3.5 9B via your own endpoint went into plan 7.9. Updated chat/structured 0.1.4
  (web-llm override removed), listen 0.1.8, speak 0.1.7, avatar 0.1.9, rig 0.1.5, retarget 0.3.2,
  presence 0.1.6, lipsync 0.1.8 (its bellows override removed), models 0.2.5. Chrome: robot still
  dances through Motion → Alive.
- **722d8b7 E1**: `engine/inbox.ts`; MQTT, WebSocket, OSC, Serial (every line, unfinished tail kept),
  CLASP Subscribe get Received / Messages / Dropped + Deliver (Latest | Every message). Burst tests.
- **ce9df5b P1**: Debug → Performance (`services/perf/nodeCosts.ts`, `PerformanceSection.vue`), On
  nodes badge in BaseNode (`ui.showNodeTimings`, > 0.5 ms).
- Next: 7.9 (chat backends + own endpoints: security-relevant, per plan: key in browser storage,
  never in flows), 7.2 stems, 7.3 audio to MIDI, 7.4 segment everything (note: hackbuild's FastSAM is
  AGPL upstream, commercial false: needs the maintainer's call before shipping it).

## 2026-12-03 (later): U1 node UI pass and U2 Workstation done

- **95ae4ec U1**: every node since 1.9 looked at in Chrome, collapsed and expanded, at 100 % beside
  older nodes. **Collapsed nodes kept an empty box** as tall as their ports (BaseNode's port-count
  min-height applied when collapsed): fixed for every node. **Run buttons** on the face via
  `engine/nodePresses.ts` (`press()` from an action; `ctx.trig` counts a press as a firing; nodes with
  their own edge detection OR in `takePress`): LLM, LLM → JSON, Text to Image, Text to Speech, Motion,
  Timeline. NodeView: row-level `surfaces` (setup rows panel-only) and the **expose button** on the
  panel (ui nodes had lost it). Asset widgets fall back to the control's `samples`. Speech to Text
  `when`-gates its mode settings; Timeline shows every track (`ui` rows). Checklist in
  `docs/agents/NODE_UI_CHECKLIST.md`; NODE_SPEC updated (button renders now).
- **91a4b44 U2**: Workstation face is one line per track (instrument + settings under ▸); Properties
  strips fold (Show all details); New seed + Export WAV buttons; "auto" hits, 0.00 levels.
- Next: E1 (every message counts), P1 (performance view), then 7.4, 7.2, 7.3, 7.9.

## 2026-12-03 (small hours): self-audit of 1.12, the comparison review

- **a225871** fixes the self-audit (`AUDIT_2026-12-02_1.12.md`): Kokoro now plays into the **master
  bus** (it had bypassed the recorders' tap; verified in Chrome with `speak`'s stub engine), Rate/voice
  change in place, Voice mode hears before a speech model loads, and a test keeps the web-llm
  override equal to its dependency (EOVERRIDE otherwise).
- The maintainer passed on a ChatGPT comparison with Pd/Max/TD/Node-RED. Checked in
  `strategy/COMPARISON_REVIEW_2026-12-02.md`: mostly accurate; confirmed that MQTT/WebSocket/OSC keep
  only the last message with no per-message pulse, and that per-node timings are measured but not
  shown. New plan items **E1** (every message counts), **P1** (performance view), **G1** (buffers +
  GPU compute spike), **K1** (unattended runs, with kiosk). Order: U1, U2, E1, P1, Phase 7's rest.
- Gotcha: importing `tone` from the console via `/@id/tone` loads a second copy; nodes from the two
  can't connect ("A value with the given key could not be found"). Take the context from LATCH's own
  nodes (`audioManager.getMasterOutput().context.rawContext`).

## 2026-12-02 (late): S1 sample library and M1 new models done

- **d682dbb S1**: `services/assets/samples.ts` catalog (`sample:` ids) over `public/samples`; asset
  pickers take `props.samples` (avatar/model/motion/audio/midi) and list fitting samples under the
  library; picking keeps one in the library (`assetsStore.addSample`); `getAssetUrl` falls back to
  the site for an unkept sample, so shared flows work. Asset Browser has a Samples section. 3D Model
  (gltf-loader) gained a `file` picker. The robot is ARBOR's placeholder (Quaternius UAL mannequin,
  CC0), rebuilt by `scripts/make-robot-sample.mjs "~/Downloads/arbor (3).html"`; moheeb.glb and
  dog.glb copied from dog-simulator/app/assets. Chrome: the robot dances (Motion, its own clips)
  beside the dog.
- **becb0da M1**: Gemma 4 E2B + Qwen 3.5 0.8B–9B in the WebLLM catalog (LLM, LLM → JSON); Qwen 3.5
  0.8B and Gemma 4 E2B in Image Captioning / Vision-Language (`IMAGE_TEXT_RE` in ai.worker); Janus-Pro
  1B in a **new Text to Image node** (7.1; `generateImage` in the generative lane). 389 nodes.
  **None of the new models run yet** (2–6 GB downloads): worth one real run each, Qwen 3.5 0.8B
  vision (650 MB) first, then Janus.
- Next: U1 (node UI/UX pass, new nodes first) and U2 (Workstation node + Properties panel).

## 2026-12-02 (night): 7.5 voices; S1, U1, U2 added to the plan

- **42dcad6** Speech to Text: Voice mode (`@hackbuild/listen` VAD machine on Silero VAD v5 in the AI
  worker, sharing YOLO's onnxruntime run queue; or the level), Talking input / Barge In / Speech
  Start, Moonshine Tiny and Base. `AudioBufferService.takeTap()` is a seamless 16 kHz stream (a test
  caught a sample slipping at read seams). Chrome: real Silero ran (silence and a −17 dB music loop:
  no speech; a bellows-voice sentence: found within its span). Moonshine not run in a browser.
- **75c622a** Text to Speech: Kokoro engine, opt in (maintainer's call: CDN, never bundled;
  memory `kokoro-optin-decision`). kokoro-js 1.2.1 web build fetched in its own worker, SHA-256
  checked, run from blob:; agreement per browser, keyed to the pin, behind a confirm with the notice.
  Plays through Tone's master (recordable), Level and Status outputs. Electron CSP: + the pinned
  transformers 3.5.1 dist path. Not run against the real model (agreeing is the maintainer's step).
- Maintainer added **S1** (sample library: his likeness, the dog, the pink/black robot, all loaded
  only when picked), **U1** (node UI/UX pass, new nodes first, esp. uncollapsed) and **U2**
  (Workstation node + Properties panel) to 1.12; ROADMAP has them. Robot candidate needs his
  confirmation (`mf robot` VRM, licence "Other").
- Library is 57 flows now (the maintainer added some).

## 2026-12-02 (after the cold review): 1.12 started, LLM → JSON

New local branch `release-1.12` on `release-1.11`. **7.6 LLM → JSON** (40da884): one JSON object from a
local WebGPU model, shaped by an example object or a JSON Schema; WebLLM's grammar (`response_format`
with the schema, sanitized by `@hackbuild/structured`) and a fallback to asking in words when the
runtime refuses it (now in `WebLLMService`, any caller can pass `schema`). Valid/Error check the reply
(`llm-json/shape.ts`); JSON holds only whole objects. Deps: `@hackbuild/chat` and `structured` 0.1.3,
with an `overrides` entry pinning `@mlc-ai/web-llm` to `^0.2.89` (chat pins 0.2.84 as a peer; npm
can't resolve a `$` reference to a scoped package, hence the explicit range). Tests drive a real
WebLLMService over a scripted engine; 6 mutants caught. Chrome: node renders, broken shape and empty
prompt reported; **not run against a real model** (none cached; ~1 GB download) — worth one run
with Llama 3.2 1B to see XGrammar take a schema. Gates: 406 files, 4440 tests. Next: 7.5 voices.

## 2026-12-02 (late night): cold review of 1.11 done, all findings fixed

Table in `AUDIT_2026-12-02_1.11.md` (cold review). Two serious: **VRM 0.x avatars faced the wrong way
for every character node** (2a7340a; VRoid Hub's 0.x models) and **Body → Avatar's smoothing
multiplied later additions** (f177299). Also dd54918 (unwire/arm-switch release, Alive's stance on a
turned avatar, Motion's Play-on-start, upload types, parsed-scene free) and 1b26173 (avatars applied
before Render 3D draws: a frame less latency). Gates: 404 files, 4427 tests. Chrome: a 0.x Boxy
(served for the check only) waves its right arm. 387 nodes. Next: Prepare 1.10 on the maintainer's
word, then 1.11 (CHANGELOG split, toolchain lock); the maintainer's camera checks.

## 2026-12-02 (night, after Body → Avatar): LUT FX; cold review of 1.11 running

- 0ca9977 **LUT FX** (`image-fx-lut`, `services/visual/lut.ts`, `fx/lut.ts`): `.cube` (library/URL) or
  built-in looks made in code; N² × N RGBA texture, trilinear in the shader, bound as iChannel1 like
  Feedback; per-node texture freed on Stop/delete/new table; 1D and > 65 refused. Tests: parser,
  layout via a CPU copy of the lookup; Chrome: colour bars grey / unchanged / teal-orange. 387 nodes.
  Closes the last item of the November parity list (`PARITY_CHECK_2026-12-02.md`).
- A single cold reviewer is reading `release-1.10..release-1.11` (Characters); findings and fixes go
  in `AUDIT_2026-12-02_1.11.md`.

## 2026-12-02 (night, after Motion): 6.7 spike and Body → Avatar (`release-1.11`, local)

Maintainer: "ultrathink continue". Spike in `plans/POSE_SOLVER_SPIKE_2026-12-02.md`: round trip
(posed test skeleton → MediaPipe world landmarks → solve → compare). Ours: limbs and head exact
(0.00°), hips/chest 5.5°/3.5° (4-point torso ambiguity), mean < 6° at 1 cm noise. kalidokit 1.1.5
(installed in the scratchpad only, bundled build): best of 8 mappings 50° mean limb error, 34.5° hips;
no Node ESM import; last published 2022-05. **Decision: our own solver.**
- 65eee48 **Body → Avatar** (`avatar-pose`, `solve.ts`): hips/chest
  frames from hip and shoulder lines, head from ears and nose, limbs aimed along landmark segments in
  the parent's current frame; MediaPipe world (y down, z away) → avatar space by a 180° turn about X;
  Mirror swaps sides and reflects. Visibility gate, smoothing, eases to rest when lost, restores on
  removal. Mirror Me now: Pose → Body → Avatar (head off) → Alive (arms/blink/look off) → Face → Avatar.
  Helpers `tests/helpers/poseLandmarks.ts`; skeleton helper has legs, toes, middle-finger bases.
- Chrome: loads at 61 fps, no errors, Boxy untouched with no camera. **The live axes and Mirror Me
  are the maintainer's to try (camera).** 386 nodes.
- Left in Phase 6: wardrobe UI, MMD, VMD/VRMA face tracks. Next: Speech Actions (needs the word-timing
  choice) or the cold review of 1.11 (everything in Characters is built).

## 2026-12-02 (night, last): 6.6 Motion (`release-1.11`, local)

Maintainer: "ultrathink continue". f97c7e2 **Motion** (`avatar-motion`, `@hackbuild/retarget` 0.3.1):
BVH/VMD/VRMA/FBX/GLB from library or URL, or the avatar's own clips (handles now carry `source`; the
file is reloaded raw). Everything becomes `HumanoidMotion` (local rotations in the normalized space,
identity rest; confirmed in retarget's types), written straight onto `avatar.bones` (now the same
for every rig), hip travel optional (`Travel`, off by default), `restForRetarget` for odd rests.
Clip/Speed/Loop/Done/Stop-holds, crossfade from any showing pose, a clip change is a new start
(Play on start plays it). Clip Player refuses avatars (their normalized copy undid the mixer).
`public/samples/wave.bvh` (CC0, `scripts/make-motion-demo.mjs`), Boxy builder `clips: true`
(Raise, Hands down on the rolled rig). Tests on the real library, mutation-checked; Chrome via the
Examples panel (new **Boxy Waves**): elbow 0.26 m over the shoulder, hand sweeping, 60 fps; flow
deleted. 385 nodes. The maintainer had opened "Map a Surface" and another empty "Untitled Flow"
(53 flows): theirs, untouched.
- Not yet: VMD/VRMA face tracks onto expressions; a VMD/VRMA/FBX file test (BVH and GLB tested).
- Next: Speech Actions (`@hackbuild/act`), then 6.7's spike.

## 2026-12-02 (night, later): parity check and new hackbuild packages

`plans/PARITY_CHECK_2026-12-02.md`: the parity plan's November gap list is closed except physics
(5.11), splats (5.10), depth mesh (5.9), WebXR (5.12) and a LUT node; per tool, what's left is
platform (Node-RED: server I/O, ecosystem, headless; Max: multichannel, externals; TouchDesigner:
geometry pipeline, physics, native video I/O). Eleven new `@hackbuild` packages placed; top picks
`act` (speech-timed gestures) and `live2d` (needs the maintainer's licence call). Order proposed:
6.6 → speech actions → 6.7 spike → Live2D → Phase 7.

## 2026-12-02 (night): hackbuild libraries updated

Maintainer: "check hackbuild libraries for latest versions". d661cd6: avatar 0.1.7 → 0.1.8, lipsync
0.1.5 → 0.1.6 (both only re-pin rig), rig 0.1.3 → 0.1.4 (VRM 1.0 finger names mapped on non-VRM
rigs), models 0.2.3 → 0.2.4 (sdxl-turbo and sd-1.5 pinned with SHA-256), weights 0.1.3 → 0.1.4 (file
split, same exports). Already current: ai-env 0.1.2, cameras 0.1.3, ik 0.1.4, media 0.1.2, presence
0.1.4, organic 0.1.3. Gates green (400 files, 4392 tests, incl. the real-library avatar tests). lipsync
still pins bellowsjs 0.5.0 exactly (overrides stay; the upstream fix is a `^`). For 6.6: retarget is
at **0.3.1** (adds `restFromPose`/`restForRetarget` for files that rest in no standing pose).

## 2026-12-02 (later): second audit of the characters work

Maintainer: "ultrathink audit, update handoff, continue". 3b63253: Face → Avatar owns the face while
tracking (relaxed and blink held at 0) and lets its channels go once the face is lost; Lip Sync lets
go of the mouth between words; Avatar's Clip Player tip narrowed (VRM and cm-scale FBX clips need 6.6).
Table in `AUDIT_2026-12-02_1.11.md` (second pass). Also checked: three-vrm's look-at stays idle
without a target; the characters pass under the Vite 8 toolchain (run in the worktree, then reset).
- The "Untitled Flow" was created at 18:12 local; no browser action of these sessions falls between
  17:21 and 18:18, so it is most likely the maintainer's. Left alone.
- When 1.10 ships: release-1.11's CHANGELOG "Unreleased" also holds the 1.10 lines (move the 1.11
  ones under a new Unreleased after the rebase), and its package-lock needs regenerating on top of
  the Vite 8 lock (toolchain-vite8), in a worktree.
- 2483c3c **GLB and FBX avatars get the normalized skeleton** (`unifyRig` → `toVrm`): every character
  node turns bones in the body's frame, which a Mixamo/Blender rig's own bones aren't in (along the
  limbs, rolled), so a nod tilted the head. The avatar's object is now the group holding model and
  normalized skeleton; expressions come from the morph names via a VRM expression manager (a full
  smile blends blinks away, by toVrm's design). `scripts/avatar-glb.mjs` builds Boxy as bytes: the
  shipped VRM (identical) or a Mixamo-style rig (bones along limbs, spine roll, cm under a 0.01
  Armature); `avatar/rigs.test.ts` proves the bug on raw bones and the fix. **Clips on avatars now
  wait for 6.6 on every format** (the normalized copy overwrites raw clip bones, as on VRM before).
- b3c11a0: the Mixamo test rig's inverse binds were scaled 1/100 instead of 100 (skin collapsed on
  the GPU, bones fine; caught by loading it in the editor); a rigid-bind test guards it. Chrome,
  served for the check only: draws like the VRM, Alive's arms-down reaches the Mixamo bones, 60 fps.
- Next: 6.6, now that every avatar has the same normalized skeleton: play `HumanoidMotion` onto it
  (BVH/VMD/VRMA through `@hackbuild/retarget`; an avatar's own GLB/FBX clips through
  `sampleAnimationClip` → `RetargetRig.toHumanoid`), likely by letting Clip Player recognise an
  avatar. Then 6.7's pose-solver spike, then the cold review of 1.11.

## 2026-12-02: audit of the characters work (`release-1.11`, local)

Maintainer: "ultrathink audit and continue". Findings and fixes in `AUDIT_2026-12-02_1.11.md`;
17d122e: two adders on one bone piled up (now one shared record per bone, first adder per frame
takes last frame's additions off), Lip Sync stuck silent on voices without mouth readouts, the
upload dialog refused model/MIDI/SoundFont files, Avatar wording. Live re-check: chest steady, hand
on the point.
- Outside the branch: v1.9.0's release run failed only on macOS notarization (Apple agreement;
  Create Release skipped, as before). Dependabot PR #16 (14 minor/patch bumps) fails one test:
  `@mediapipe/tasks-*` 0.10.35 vs the WASM CDN pin 0.10.32 (the pin needs the same bump). It also
  moves onnxruntime-common 1.24 → 1.31 and monaco 0.55 → 0.58: worth a look before merging.
- An empty "Untitled Flow" (created 2026-12-02 01:12 UTC) appeared in the dev library; not made by
  these checks as far as can be told, so left alone (51 flows now).
- b6207a5 **Face → Avatar** (6.2): ARKit blendshapes → VRM presets solved jointly (`FaceSolver`:
  bounded least squares over `@hackbuild/rig`'s `ARKIT_COMPOSITES`, warm-started; one by one an open
  jaw lit every vowel), `relaxed` not tracked (a smaller happy; closes VRoid eyes), Perfect Sync
  passes ARKit names through; head rotation (Face Mesh degrees) over neck/head 0.4/0.6 via
  PoseLayer; Mirror (swaps L/R names and turn direction), Flip up/down, Smoothing; a lost face eases
  back. `@hackbuild/rig` now a direct dependency. **The camera path is unchecked here** (permission
  prompt): Mirror/Flip exist because the signs couldn't be seen. Chrome: runs at 60 fps with no face,
  passes the avatar, head untouched.
- f80d698 examples (6.8): Reach for the Ball (no devices; checked via the Examples panel's Open as
  new: hand exactly on the moving ball, chest within ±0.15 rad, 60 fps; flow deleted), Talking Head
  (Textbox → Speak → Lip Sync + Audio Output), Mirror Me (camera). Boxy: BlinkL/BlinkR, O and E
  mouth shapes (ih/ou/ee/oh bound). 384 nodes.
- Left in Phase 6: 6.6 clips on avatars (`@hackbuild/retarget`, M), 6.7 body → avatar after the
  pose-solver spike (kalidokit vs rig+ik), MMD (needs its folder of textures), a richer wardrobe UI.
  Then the cold review of 1.11.

## 2026-12-01 (later still): 1.11 characters started (`release-1.11`, local, from release-1.10)

- 9a917b4 **Avatar** + drop-in category **Characters** (parity 6.1; decision 15). `@hackbuild/avatar`
  0.1.7 + `@pixiv/three-vrm` 3.6.1 (MIT, pinned; all 17 added packages MIT), loaded lazily with the
  first Avatar. VRM/GLB/glTF/FBX from the library (asset picker) or a URL; expression + amount
  (input overrides), Hide parts (wardrobe by name), clips handed to Clip Player (put on the root),
  status and licence readouts (VRM meta via `checkRedistribution`). `services/visual/avatars.ts`:
  avatars by root `Object3D`; `updateAvatars` runs at the end of each frame (the node state's
  `endFrame`), so later character nodes override the Avatar's own expression. MMD left out (needs its
  folder of textures; three-mmd is a beta). 379 nodes, 22 categories.
- `public/samples/avatar-demo.vrm` ("Boxy", CC0, 43 KB) from `scripts/make-avatar-demo.mjs`: VRM 1.0,
  17 humanoid bones, a mesh per part (Body, Skin, Shoes, Eyes, Mouth, Hat, Antenna), aa/happy/blink
  bound to morphs, a spring antenna. `demo.test.ts` loads it through the real libraries (format,
  bones, Hat part, licence verdict, happy → Smile morph). The package README says no real model had
  been loaded in a browser before: this is the first; **a real VRoid VRM is still untested** (the
  maintainer's to try).
- Chrome (dev, own tab): scratch flow Avatar → Scene 3D → Render 3D → Main Output at 60 fps, status
  and licence on the node, Happy moved the Smile morph to 1, "hat" hid the Hat, Stop detached the
  model, no console errors. Scratch flow deleted (store, IndexedDB, and a `deleted` broadcast for
  the other tab): 50 flows. Note: `flows.deleteFlow` alone leaves the DB row; use the library's path.
- 69ccd6b **Alive** (6.3, `@hackbuild/presence` 0.1.4 + organic): arms down (`restStanceFromThree`, read
  at setup), breath on the chest, gaze toward Look X/Y/Z (avatar-root space) with presence's
  aversions, blink and mood through presence's `Face` (owns moods and the lid; rests at happy 0.25 /
  relaxed 0.3). Breath and gaze are additive: Alive keeps the pose under its addition and what it
  left, and takes its addition off next frame only where the bone still holds what it wrote (so a
  Clip Player before it keeps animating). Removing it restores arms, chest, head and face. Tests run
  the real library on a skeleton; mutation-checked.
- c073920 **Lip Sync** (6.4, `@hackbuild/lipsync` 0.1.5): one Voice wire. `routeSinger` registers each
  bellows voice's audio output with its articulator frame (`services/audio/voiceMouths.ts`), so Lip
  Sync maps the real jaw/lips/tongue (`articulatoryFrame`) to aa/ih/ou/ee/oh; other audio goes
  through an AnalyserNode into `LipSync` level mode (Sensitivity = its gain). Overrides entry points
  lipsync's exact bellows peers at LATCH's copies (it pins bellowsjs 0.5.0; LATCH has 0.5.2).
- Chrome (dev, own tabs, scratch flows deleted each time, 50 flows): Boxy → Alive at 61 fps, arms
  1.18 rad down, head turned, blinks to 0.83, breath cycling; Speak (Metronome 12 bpm) → Lip Sync:
  source "voice" 75/80 samples, all five vowels, Mouth "A" morph to 0.97, no console errors. Each new
  package made Vite re-optimize and reload every :5173 tab once (the maintainer's too).
- e0fdd67 **Look At** + **Reach** (6.5, `@hackbuild/ik` 0.1.4, wasm inlined; `registry/characters/ikLib.ts`).
  Look At: any object's +Z toward a point/target (slerp by Amount); an avatar's chest/neck/head via
  `lookAtChain` (shares 0.15/0.35/0.5, `DEFAULT_LOOK_LIMITS`, Behind output). Reach: `solveTwoBone`
  on upper/lower/hand, point in avatar space (root.localToWorld) or a target object, pole down-back
  in the avatar's frame, Weight. `services/visual/poseLayer.ts` = Alive's take-off logic, shared by
  all three. Chrome: elbow below, head yaw −0.48 toward the point, 60 fps, no errors; the hand 3 cm
  off was put down to frame order, but was the chest spinning (fixed next, 17d122e).
- 383 nodes. Next: 6.2 Face → Avatar (camera: the maintainer answers the permission prompt, so its
  live check is theirs), 6.6 clips via retarget, 6.7 after the pose-solver spike, 6.8 examples
  ("Mirror Me", "Talking Head"). Before 1.11 ships: a cold review of the characters work.

## 2026-12-01 (1.9.0 shipped): audit, branches moved onto main

Maintainer: "ship it. ultrathink audit then update handoff then continue".
- **1.9.0 shipped:** PR #15 squash-merged (a5669e7 "Release 1.9.0 (#15)", tree identical to
  `release-1.9`), annotated tag `v1.9.0` pushed (the release workflow's macOS notarization will fail
  as for every tag since 1.4.3, until Apple's agreement is accepted). latch.design served it within
  minutes: "All Categories (376)", no console errors on a fresh load (read-only, own tab, closed).
- `release-1.10` rebased onto main (`--onto main release-1.9`, identical tree; built in a worktree
  and moved with `reset --keep`, so the dev server's files never changed; backup
  `release-1.10-pre-rebase`). `toolchain-vite8` rebased onto it (only CHANGELOG and HANDOFF
  conflicted, both sides kept; backup `toolchain-vite8-pre-rebase`): gates under Vite 8 OK (390
  files, 4328 tests, lint 0 errors), the production build keeps the player's split (3.5 KB entry that
  only picks a chunk; no Dexie in the entry, boot or payload chunks), and a player link played on
  `vite preview` at 61 fps with no console errors (its localStorage key removed afterwards).
- **Audit, the player on latch.design's origin:** script runs only through the three code-node types
  (`function`, `expression`, `audio-code`), all behind the trust prompt. No `v-html` or `innerHTML`
  takes flow data; the custom-node compiler isn't reachable from a flow; the Emulator's loader script
  is pinned to the EmulatorJS CDN or the same origin; `DOMParser` documents are inert. Cross-tab
  messages carry only flow ids, and the player never saves or announces (no `usePersistence`), so it
  can't change an open editor's flows. So "Play without code" keeps the library out of reach; with
  trusted code it's the open own-origin question (8″).
- `toolchain-vite8` stays one commit on top of `release-1.10` (the dev server on :5173 runs Vite 5
  `node_modules`); fast-forward at 1.10's Prepare, then `npm ci`.
- Next: 1.11 characters on a branch of its own (`release-1.11`, from release-1.10), so 1.10 can
  ship as it is on the maintainer's word: 6.1 Avatar first.

## 2026-12-01 (after the audit): Timeline fixes and the standalone player (`release-1.10`, local)

Maintainer: "audit and then continue. check plan, what more remains. keep going".
- **Audit** of the post-1.9.0 work: the toolchain lockfile changes no runtime package (only `entities`
  7.0.1 hoisted); Timeline fixed (be606d9): track outputs 2–4 show with their controls and every track
  plays (a wire on a hidden one keeps its values), Restart/Play with negative Speed start from the
  end, a shorter Length moves a paused playhead.
- **Standalone player** (1.9.0 item 2; rules 8′, build choices 8″ in the roadmap): `main.ts` picks the
  editor (`appMain.ts`) or the player (`player/boot.ts`) before anything else loads. The player
  decodes `/play#1.<base64url DEFLATE>` (`services/player/payload.ts`: fflate, 20 MB unpack cap),
  scopes IndexedDB to `latch-play-<hash>` (`services/storageScope.ts`; `database.ts` takes its name
  from there and throws if opened first), then mounts `player/PlayerApp.vue`: a Start overlay (what
  the flow can reach), the import trust prompt in `mode="play"` when it has code, then
  `ControlPanelView` with `player` (no layout editing or editor link, Escape only leaves fullscreen,
  a Fullscreen button, scenes recall-only). Sharing (`services/player/share.ts`): Copy Player Link
  and Export Player File in a flow tab's menu; secrets always removed; warns about library files and
  a missing Main Output; the file is script-free HTML with a meta refresh.
- `summarizeFlowTrust` now finds hosts (URLs anywhere, host-like settings, unsaved defaults) and
  lists them; more capability labels (camera = camera or microphone, as the requirement means).
  README's "sandboxed" claim for code nodes corrected.
- Checked in Chrome on :5173: link copied from a scratch flow (1 KB), player overlay, Start plays at
  60 fps, Stop; with a Function node the prompt shows player wording and "Play without code" plays;
  no new database appeared (the flow uses no storage); scratch flow deleted, 50 flows as before.
  Export Player File not clicked (it downloads into the maintainer's folder); unit-tested instead.
- Then: Start-here steps (9984803, decision 14's cheap form: `steps` on snippets, a card on the
  canvas), **Duck** (20dd33e, sidechain at audio rate; checked in Chrome with a meter, no sound out:
  −15.2 dB at Depth 0, −27.9 dB at 0.75), and the player's **cold review**: five findings, all fixed
  (table in `AUDIT_2026-12-01_1.10.md`). Open for the maintainer: the player on its own origin.
- Next: the toolchain branch onto release-1.10 once #15 is in; 1.10 Prepare when the maintainer
  wants it (the player is the headline).

## 2026-12-01 (after Timeline): Vite 8 toolchain step (branch `toolchain-vite8`, local)

- Branched from `release-1.10` and built in a separate worktree, so the dev server on :5173 kept its
  Vite 5 `node_modules`. Vite 8.4, vitest 5.1, @vitest/coverage-v8 5.1, happy-dom 21, @vitejs/plugin-vue
  6.1, electron-vite 6; `@types/node` 20 → 22 (vitest 5 peer). Netlify pinned to Node 24 (Vite 8 needs
  20.19+/22.12+; CI already uses 24).
- Three test incompatibilities, none in app code: happy-dom 21 has a `getContext` that returns null
  (setup's 2D mock now installs when it does), checks `srcObject` is a MediaStream (Screen Capture's fake
  stream gets its prototype), and vitest 5's `vi.fn` arrow mocks can't be `new`ed (STT test).
- Checked: gates (384 files, 4292 tests; lint 47 warnings, as before), `vite build` (licences file
  lists the same packages plus @babel/runtime, MIT), `electron-vite build` (main imports and the CJS
  preload unchanged), dev server on :5174 (377 nodes; Title in 3D plays at 60 fps, no console errors).
  The desktop app itself wasn't launched; CI's four desktop builds cover packaging.
- Vite warns that `vite.config.ts` uses `__dirname` and an extensionless import, which its future
  native config loader won't support. Harmless now.
- Ships with 1.10 (merge `toolchain-vite8` into `release-1.10` once #15 is in), or on its own.
- Next toolchain step: the pinia and vue-router majors with `@lucide/vue`, then TS 6.

## 2026-12-01 (late night): 1.9.0 is PR #15; Timeline on `release-1.10`

- PR #15 (Release 1.9.0) green after re-running mac-arm64 (an expired GitHub asset link while
  downloading Electron, not the code). Preview smoke-tested on the production build (376 nodes,
  Animated Model and Title in 3D run, fonts lazy, no console errors). **Merge waits for the
  maintainer** to listen to the Workstation (decision 16); then tag `v1.9.0`.
- New local branch `release-1.10` (from release-1.9, not pushed): a370791 **Timeline** (8.2; four
  curve tracks with ranges, loop, speed, scrub, Play/Stop/Restart/End) and the Properties panel now
  renders curve and gradient controls (it showed only their labels). 377 nodes.
- When #15 merges (squash): rebase with `git rebase --onto main release-1.9 release-1.10`.
- Next without decisions: the standalone player per decision 8′ (L, security-sensitive: build behind
  the rules as written, cold review before shipping), or the toolchain step (Vite 8 + vitest 5 +
  happy-dom 21).

## 2026-12-01 (night): 1.8.1 shipped; the open decisions taken and built (branch `release-1.9`)

Maintainer: "merge and tag, then think thru the rest … decide what's best and do that".
- **1.8.1 shipped:** PR #14 squash-merged (2d65c40 "Release 1.8.1 (#14)"), annotated tag `v1.8.1`.
  latch.design served 1.8.1 within a minute (361 nodes, no console errors; production checked
  read-only). The release workflow fails on macOS notarization as for every tag since 1.4.3 (Apple
  agreement). `release-1.9` rebased onto main (`--onto main release-1.8.1`, identical tree; backup
  branch `release-1.9-pre-rebase`, local).
- **Decisions 16–22 and 8′** in the roadmap §6. Built, one commit each, failing-first tests:
  af4d3c1 a 1.0 Workstation keeps its mix (no delay, old reverb) when it becomes tracks; 66d73e1 MIDI
  mappings in the tab used last (`services/input/midiOwner.ts`); 2cc462b Copy/Export ask about secrets
  (`utils/secretControls.ts` replace/count, `services/security/exportSecrets.ts`,
  `ExportSecretsModal.vue`); 9d244c8 **Text 3D** (`services/visual/fonts.ts`, opentype.js +
  @fontsource/jetbrains-mono, notices in THIRD_PARTY_NOTICES.md) and examples Title in 3D + Animated
  Model (`scripts/make-clip-demo.mjs` → `public/samples/clip-demo.gltf`); cb28aae **Replicator** +
  **Copy Index** (`engine/expandGraph.ts` `hostsSubflow`, `copyCount`). 376 nodes.
- 5bbaeb3: a flaky live-detection test (one macrotask flush) waits ten turns. The local gate script
  piped through grep and hid a failing exit; it now exits non-zero.
- Not built: the standalone player (rules written, decision 8′); 8.2 timeline; the toolchain step.
- Next: final cold review of what the 1.10 review didn't see, then Prepare 1.9.0, push, PR, CI,
  preview smoke; merge waits for the maintainer's listen (decision 16).

## 2026-12-01 (latest): 1.8.1 is PR #14; 1.9.0 started: subflows run (branch `release-1.9`, local)

**Resume here.** **1.8.1 = PR #14** (`release-1.8.1` pushed; version 1.8.1, CHANGELOG titled; every
check green incl. all four desktop builds and the Netlify preview). **Not merged, not tagged**: merging
deploys latch.design and `v1.8.1` starts the desktop release, both on the maintainer's word.

`release-1.9` (local, from `release-1.8.1`; rebase onto main after #14 is squash-merged):
- cadbe72 label rename undoable (#11); c4f0ff8 Dependabot (grouped minor/patch monthly, no majors);
  e5a7946 HANDOFF entries before November → `archive/HANDOFF_2026-06_to_2026-07.md`; f38b4c1 roadmap
  §2.4 = status of every other plan doc (many headers were stale).
- **Subflow runtime (1.9.0 item 1)**, 569a2cd: `engine/expandGraph.ts` expands instances in
  `updateGraph` (ids `inst/inner`, nested `a/b/c`, recursion/missing → `_expandError` on the node);
  Subflow Input/Output pass-through (executors co-located; `engine/executors/subflow.ts` deleted, no
  hand-wired lifecycle left); outputs and the first inner error folded onto the visible instance
  (`foldSubflowInstances`); `registry/subflows/subflow` is a real node (362) with a Subflow picker
  (`props.optionsFrom: 'subflows'`), so a palette node reuses any subflow; `flows.syncSubflowInstances`
  (App watches `subflowPortsSignature`) writes typed `_dynamic*` ports and prunes wires to removed ports
  (never while the subflow is missing); Ctrl+G types ports from the inside ports and keeps a
  `multiple` input's wires apart; `useExecutionEngine` re-syncs when a used subflow changes.
- fd233ef wires from `_dynamicOutputs` coloured by type; 69fd376 Cmd+Shift+G unpack works on a Mac
  (it opened the create dialog). 46fc4b3 export bundles the subflows a flow uses; merge import
  re-points instances; agent export masks secrets in every flow of a bundle (would have leaked).
- Tests: `tests/unit/engine/subflow-runtime.test.ts` (golden, incl. qualified-id GC and a no-`split('/')`
  guard), `tests/unit/stores/subflow-instances.test.ts` (Ctrl+G doesn't change results, end to end).
  Mutation-checked. Gates: typecheck, lint 0 errors (47 warnings), 4106 tests.
- Chrome (dev): LFO → Add → [Scale] → Monitor, Ctrl+G, play: correct values; second Subflow node from
  the palette picks "Scale" and runs separately; editing inside updates both live; Cmd+Shift+G unpacks
  with the same result; delete + Stop clean; no console errors; 45 flows before and after.

- 976f990 **subflow navigation**: `flows.editStack` + `enterSubflow`/`exitSubflow` (any other
  `setActiveFlow` clears the path); `components/canvas/SubflowBreadcrumb.vue` over the canvas (steps,
  Back, Esc with nothing selected); double-click a Subflow node or Ctrl+E steps in. Help modal updated.
- 51bdbcd **Ramp** (`timing/ramp`: loop phasor / once over a duration, Wrap/Done) and **Edge**
  (`logic/edge`: rising/falling/both, hysteresis) from the June Phase 5 list; example **Laps**. 364 nodes.
  `blur.passes` was already wired (plan line stale).
- PR #14's Netlify preview smoke-tested in Chrome: boots with 361 nodes, MIDI File Song plays at 60 fps,
  both players in step, no console errors (test flow removed from the preview's storage).
- Gates: typecheck, lint 0 errors (47 warnings), 4123 tests.
- f361ea5 **audio modulation inputs** (June Phase 5): Delay feedback/wet, Reverb/Distortion/Bitcrusher
  mix, Filter Q, Compressor ratio as ports, read via `ctx.num`, clamped (delay feedback ≤ 0.95).
  Sidechain left (Tone's Compressor has none).
- b112081 **Lathe 3D, Line 3D** (parity 5.6; `registry/3d/points.ts` parser; Line thin ↔ tube frees what
  it replaces; `dispose3DNode` frees line geometry). Example **Vase and Ring** (checked in Chrome: renders,
  60 fps, no errors). 366 nodes. Text 3D needs a font decision; Heightfield needs the texture paths.

- **Cold review of release-1.9** (`AUDIT_2026-12-01_1.9.md`): 9 findings fixed in 61032bd. Ports now
  come from port nodes (`syncSubflowPorts`); expansion budget `MAX_EXPANDED_NODES` 5000 (a 64-node file
  made 2M nodes); `expandGraph` returns `origin` → engine write-backs (`updateNodeDataInFlow`) and
  `flowOfNode.setExpandedOrigins`; ports sanitised; presets skip secrets (`utils/secretControls.ts`),
  agent export masks presets/scenes; Unpack keeps every wire; resolver subflows only; `editPath`.
  Open: connections inside subflows (which flow's list), masking on the user's own export.
- ab7d7fd subflow port nodes laid out around the content; fit view on step in/out; one-line breadcrumb.
- 3c751d4 **Heightfield 3D** (GPU displacement, own material; example Neon Hills, checked live). 367 nodes.
- 9faf2a5 **ESLint 10** flat config (`eslint.config.js`; typescript-eslint 8, eslint-plugin-vue 10);
  warnings unchanged at 47; tautological tests fixed/removed. Production build checked.
- Dev-only: Vite HMR of the registry glob once hit a SynthNode circular import; a full load is fine.

- 1.10.0 items done ahead (no decisions needed): 3710889 **Pick 3D** (5.7; example Point at It, real pointer
  checked); 1133c48 **Camera 3D modes** orbit/follow/first person + shake (5.3, `@hackbuild/cameras` 0.1.3
  pinned, rigs write a recorder; Fixed default, no migration); 45333d9 **3D Model** (was GLTF Loader; OBJ, FBX,
  USD via lazy loaders, `services/visual/modelFormat.ts`) keeps animations + **Clip Player** (5.4/5.5;
  `services/visual/animation.ts`); dbd3573 **Particles 3D** (5.8; three.quarks 0.18.0 pinned, imported on
  first use into its own 40 KB gz chunk; steps only once inside a Scene, since quarks disposes an orphan
  system; gravity recomputed per frame as world down in the emitter's frame; example Spark Fountain).
  904cd6b **projection mapping** (8.4): Corner Pin, Mesh Warp (2–5 grid, points in node data, resampled
  on resize), Edge Blend; edited by dragging handles on the output via the shared output pointer, with
  overrides while dragging and one commit + one undo step on release (`services/output/handleDrag.ts`,
  math in `services/output/warp.ts`); example Map a Surface. Known gap: a Corner Pin inside a subflow
  can't commit a drag (qualified id), it keeps the override until Stop. 373 nodes, 4203 tests. Left in
  1.10.0: Text 3D (font licence); a Clip Player example needs an animated model file (asset decision).
- Maintainer asks (2026-12-01): be2784c **Bellows Workstation tracks** (up to 8; role + any preset/engine
  + level/pan/octave/density/reverb/mute/solo + activity light; Pad and Harmony roles; level inlet per
  track, Style + Tracks inputs, Track Activity output; node data v2 with migrate; new optional
  `NodeSpec.initialData` applied in `flows.addNode`; widget `tracks` → `TrackListEditor.vue`; model in
  `services/audio/workstation/tracks.ts`). dd26d7e **Envelope Editor** rework (per-stage log shares in
  `utils/envelopeLayout.ts`, release handle, pointer events, value fields, no wheel, fills the panel).
  3e01041 then added the rest of the workbench strip: per-track Hits/Rotate (own Euclidean rhythm on
  the role's notes; drums: hats), lamp row + Step output, delay send (shared tempo-synced delay bus in
  bellowsManager), engine macros (workbench picks; "auto" until moved, reset restores the built value).
- Cold review of 61032bd..3e01041 (docs/agents/AUDIT_2026-12-01_1.10.md): 9 findings + an older texture
  leak, all fixed with failing-first tests in ac7f429. Then **record motion** (8.3): `services/input/
  recordMotion.ts` (recorder, thinning, sampling, sanitize), `stores/motions.ts` (rAF loop → E12
  overrides while running; Stop releases), Record/Stop/Pause/Clear in `ControlBindMenu`, a section in the
  Mappings panel, saved as `flow.motions` (IDB, .latch, duplicate). Loops are seconds, not bars (no global
  transport yet). Slip this round: a Write replaced the existing `services/input/motion.ts` (device
  motion); restored from git before any commit. Check a path is free before creating a file.
- Flow count note: 4 flows appeared 2026-12-01 08:08 (two Untitled, Seed Band, Generative Melody) from
  the maintainer's own tab; browser checks now return to 49.

**Next / waiting on the maintainer:** merge + tag 1.8.1 (#14); the Replicator's behaviour (no design in
any plan; proposal in the session summary); decision 8 (standalone player); audit 1.8.1 item 9 (two
tabs both apply MIDI mappings). Without those: subflow previews/parameters, June Phase 5's audio
modulation ports, the ESLint 10 migration (maintenance track), then 1.10.0's 3D items.

## 2026-12-01 (later): 1.8.1: audit fixes, MIDI learn, MIDI files (branch `release-1.8.1`)

**(Superseded by the entry above.)** Branch `release-1.8.1` from main (b3e4348). The 1.8.0 audit's items 4–8, one commit
each, gates green (typecheck, lint 0 errors, 4049 tests):
- efb6d56 MIDI Clock: Start/Stop vs ticks already queued. `MidiSender.clear()` where the browser has
  `MIDIOutput.clear()` (Chrome doesn't); otherwise Start is timestamped after the last queued tick
  and Stop never overtakes a delayed Start (`ClockSender.start(now, cleared)`, `stop(now)`).
- f94a30b Save errors: save status is module-level (`useSaveStatus()`), status bar "Not saved · Try
  again", one toast per failure run, autosave backs off 2 s → doubling → 60 s (`autosaveDelay`).
- 211a2c7 Node versions: IndexedDB placeholders revive once their type exists
  (`migrateStoredNode(node, getDef)`); nodeType filled before migrating; newer-version data keeps
  its stamp (`versionToSave`, `_savedVersion` on known nodes); LLM reference gives data versions
  (CONDUYT Board = 2); placeholder "Unknown: x" label no longer exported as a rename.
- 6f1e4f5 Cross-tab: per-flow change counter drops a reload overtaken by a delete; a flow deleted
  here and saved by another tab comes back with a note.
- 1ea0afe Schedule sun mode: Days checked on the firing day; search starts a day earlier.
- Chrome (dev): Schedule sunset +480 weekends shows "Next Sat 01:20"; MIDI Clock sends at 128 (no
  device); play/stop clean, no console errors; test flow deleted (45 flows before and after).

Then **2.4 parts 3–4** (2.4 is now complete; details in parity plan §5 2.4 "Done"):
- 425eced **MIDI learn / key mapping**: `services/input/bindings.ts` (rules, `BindingEngine`),
  `stores/bindings.ts` (learn, apply via E12 + commit at rest, flush on Stop/flow switch),
  `ControlBindMenu.vue` (global right-click via `data-bind-node/-control/-action` on BaseNode,
  NodeView, Properties, Control Panel), `MappingsPanel.vue` (sidebar tab 'mappings'). `flow.bindings`
  through file, IndexedDB and cross-tab. `listenMidi` now passes the port name; `midiAllowed()`.
- a4b09eb **MIDI File Player / Recorder** (`registry/connectivity/`), `services/midi/midiFile.ts`,
  example **MIDI File Song** with `public/samples/pentatonic-loop.mid` (original, made with writeMidi).
- Chrome (dev): right-click → Learn key (F → LFO Phase) and Learn MIDI (fake pad → Schedule Fire
  now, fired while playing; CC → Frequency through the override, committed at rest); Mappings tab
  reads well; MIDI File Song plays at 96 BPM, two players in step, 60 fps; Recorder recorded 17
  events and wrote the file (auto-download and assets off). No console errors; 45 flows before and
  after. MIDI permission in this Chrome profile is already "granted" (no prompt appeared).
- Not verified on hardware: learn with a real controller, the player into a real synth, recording
  a real keyboard.
- Gates: typecheck clean, lint 0 errors (47 warnings, unchanged), 4083 tests.

- Cold review: `AUDIT_2026-12-01_1.8.1.md`. 8 findings fixed in cf6abc4 (two High in key learning:
  focus handed back to the control swallowed the learned key; a focused slider swallowed bound
  keys; checked in Chrome after the fix). One open for the maintainer: two tabs both apply MIDI
  mappings (item 9). 4091 tests.

**Next:** 1.8.1 ships on the maintainer's word (version still 1.8.0 in package.json; bump + CHANGELOG
title at ship time). 1.9.0 (subflow runtime, standalone player) only after asking.

## 2026-12-01 (later still): 1.8.0 released and audited

**(Superseded by the entry above.)** **1.8.0 = PR #13**, squash-merged to `main` (deploys latch.design) and tagged
`v1.8.0`. It carries everything from `release-1.8` (per-node migration, cross-tab sync, the 1.7.1
audit fixes, Schedule, port `when`, MIDI service + In/Out/Clock). `hotfix-1.7.2` (local only) is
superseded by 1.8.0 and can be deleted.
- Audit before merging: `docs/agents/AUDIT_2026-12-01_1.8.0.md`. No high findings; three fixed in the
  release (cross-tab Control Panel flip-flop + undo + connections, wire suggestions onto hidden
  ports, MIDI Out gate note-offs); items 4–9 open for 1.8.x.
- Desktop: the `v1.7.1` and `v1.8.0` release runs fail macOS notarization until the maintainer
  accepts Apple's developer agreement; then `gh run rerun <run> --failed` for each tag (Linux and
  Windows build; the GitHub release page is created only when all pass).
- Issue #1 is answered and closed. No open issues.
- Test note: BroadcastChannel reaches other vitest workers in the same process; cross-tab tests
  filter to their own flow ids.

**Next (fresh session):** 1.8.x audit items 4–8, then 2.4 part 3 (MIDI learn + key mapping +
Mappings panel), part 4 (MIDI files), then 1.9.0 (subflow runtime, standalone player). Roadmap §4.

## 2026-12-01 (later): Schedule, port `when`, MIDI rebuilt + MIDI Clock; issue #1 closed

**(Superseded by the entry above.)** Branch `release-1.8` (all gates green, 4033 tests). Still waiting
on the maintainer: the go for `hotfix-1.7.2`, and accepting Apple's developer agreement (then
`gh run rerun 46535251551 --failed`). Issue #1: reply posted and closed on the maintainer's request
(lockfile on main re-checked: nothing required excludes Android).
- f635692 **Schedule** (`registry/timing/schedule`, `services/time/schedule.ts`, croner 11.0.1 MIT
  pinned): times / sunrise-sunset / cron, days filter, Next, Fire now (E5 action). Holds the engine
  only from 90 s before a fire time to 3 s after (`ScheduleWake`). Example Hourly Chime. Chrome:
  held, fired once on time, released.
- ce2a129 **Port `when`**: ports show by control values like controls; a wired port always shows
  (BaseNode `wiredPorts`). Docs list port conditions. CONDUYT Board legacy ports use it.
- 11a1060 **MIDI service** `services/midi/midi.ts` (one MIDIAccess, ports by name, per-subscriber
  listeners, hot-plug, parse/encode); MIDI In/Out rebuilt on it (Device select via
  `deviceType: 'midi-input'|'midi-output'`, listed only when MIDI permission is already granted;
  Messages select; MIDI Out note-off timestamped). Old per-node MIDI maps removed from
  `connectivity/shared.ts`. Tests use `tests/helpers/fakeMidi.ts`.
- 56cd577 **MIDI Clock** (`services/midi/clock.ts`: ClockSender schedules 150 ms ahead with
  timestamps; ClockFollower measures BPM). `services/engineAwake.ts` shared engine hold.
- Not checked on hardware (no MIDI device here; MIDI permission on localhost is still "prompt"):
  MIDI In/Out/Clock with a real controller, a DAW's clock, a hardware synth.

**Next:** 2.4 part 3, MIDI learn + key mapping + Mappings panel (parity plan 2.4; bindings in the
flow next to exposed controls, applied through E12 overrides, `bindable` flag), then part 4 (MIDI
file player/recorder via bellows `parseMidi`/`writeMidi`).

## 2026-12-01: 1.7.1 shipped, audited; 1.8.0 started (branch `release-1.8`, local)

**(Superseded by the entry above.)** 1.7.1 is live (PR #12, d244c79, tag `v1.7.1`). **Desktop release failed:** macOS
notarization got HTTP 403 "A required agreement is missing or has expired": the maintainer must
accept the Apple Developer agreement, then `gh run rerun 46535251551 --failed` (Linux/Windows built;
no GitHub release page until it passes).
- Audit: `docs/agents/AUDIT_2026-11-30_1.7.1.md` (one cold reviewer; 6 findings, all fixed). Two were
  data loss from 1.7.1 (subflow from a self-contained selection never saved; edits during a save lost
  their dirty flag). Those, with three small CONDUYT fixes, are on **`hotfix-1.7.2`** (from main,
  version 1.7.2, gates green, not pushed): ship on the maintainer's word, then merge main into
  `release-1.8` (CHANGELOG conflict: move the three entries under 1.7.2).
- `release-1.8` (local): 6b36b38 per-node migration (`services/nodeMigrations.ts`, registry plugs
  `nodeSpecs` in; file `version` and IndexedDB `nodeVersion` stamps; CLAUDE.md has the authoring
  rule), 9fb1d07 audit fixes, c6dd411 Board data v2 (legacy guess only below v2), fe7602c cross-tab
  sync (`services/crossTab.ts`; checked with two Chrome tabs).
- Known edge: a flow reloaded from another tab doesn't re-sync this tab's Control Panel working set
  (`syncControlPanelFromFlows` carries working-set entries over, which could re-add a removed
  exposure). New flows from other tabs do sync.

**Next:** 2.5 Scheduler, then 2.4 MIDI (roadmap §4, 1.8.0).

## 2026-11-30 (latest): 1.7.1 built on `post-1.7`, waiting for the go (local, not pushed)

**(Superseded by the entry above.)** The maintainer approved `plans/ROADMAP_2026-12.md` ("do whatever you think is
best"); decisions taken are in its §6. **1.7.1 is ready**: version 1.7.1, CHANGELOG titled, gates
green (typecheck, lint 0 errors, 3980 tests). To ship, on the maintainer's word only: push
`post-1.7`, PR "Release 1.7.1", squash-merge (deploys latch.design), tag `v1.7.1` (desktop build).
- 515578f **security:** scenes/presets could carry Expression code past the import trust prompt and
  clear `_codeDisabled` (Expression's source is a `text` control). `isPresettable(c, nodeType)` now
  drops every `CODE_NODE_TYPES` source; `tests/unit/registry/code-node-sources.test.ts` pins each
  code node's source key. Mutation-checked.
- 0624396 **two tabs:** Save and the post-import save write only dirty flows (`saveChangedFlows`);
  imports mark their flows dirty. Cross-tab sync (BroadcastChannel + tombstones) is 1.8.0.
- 91b3387 **FFmpeg:** core pinned by SHA-256 + size (npm tarball = jsdelivr metadata; live download
  checked in Chrome); loads carry a generation so a reset mid-download stops that FFmpeg.
  `__setCoreFetchForTest` seam.
- 97628d0 **CONDUYT** (from firmware source; needs a board): module replies decoded from the trailing
  bytes (`moduleReplyData`), stepper arrivals from raw `MOD_EVENT`s (`stepperArrival`, board's
  `stepperDone` counter), pushed datastream values kept (`datastreamValue`), read/mode errors
  surfaced with the board's analog pins (`explainReadError`), `close()` drains the queue up to
  `CLOSE_DRAIN_MS`, NeoPixel resends after brightness, legacy watch ends with Built-in pins off.
  A0 is deliberately NOT remapped (HELLO can't say which pin it is). Board-level tests drive
  `openBoard` with a scripted SDK: `tests/unit/services/hardware/conduyt-board.test.ts`.
- 6352c82 Render 3D effect key without near/far (GTAO/Bokeh read them per render).
- R4 (tab switch while playing) verified as design, not a bug: the engine runs only the active flow.
- Drafts for the maintainer: `handoff/DRAFTS_2026-11-30.md` (issue #1 reply, CONDUYT upstream note).
- Gate script used this session: typecheck + `lint:check` + `vitest run`, commit only when all pass.

**Next:** after shipping, 1.8.0 item 1: wire per-node migration (roadmap §4).

## 2026-11-30 (later): Review and one roadmap (branch `post-1.7`, local, not pushed)

**(Superseded by the entry above.)** `docs/agents/plans/ROADMAP_2026-12.md` is the plan of record. It is the plan of record: status
of every older roadmap item checked against the code, a ranked bug list, releases 1.7.1 → 1.12.0, what
is cut or deferred, and 15 decisions waiting on the maintainer. No feature work until the plan is
approved. Gates on `post-1.7`: typecheck clean, 3961 tests pass, lint 0 errors. Chrome: essentials,
Firefly Bokeh and A Day Goes By OK on dev; latch.design boots 1.7.0. **New, high:** scenes/presets can
carry Expression code past the import trust prompt and re-enable it (`utils/presets.ts:27`, plan §1.4
R1); fix first in 1.7.1. Desktop app is still on 1.5.0 (no tags since).

## 2026-11-30: 1.7.0 released, audit, palette essentials (branch `post-1.7`, local, not pushed)

**(Superseded by the entry above.)** latch.design runs **1.7.0** (PR #11, squash d8248a5): 5.1 Render 3D effects, 5.2
Environment, the CONDUYT category (12 nodes, `device` port type). Branch `post-1.7` (from main, no
upstream) holds, committed but **not pushed or released**:
- **Fix (live regression in 1.7.0):** CONDUYT Board flows from 1.6 opened with their built-in pins
  off, because per-node `migrate()` is never run by any load path. `utils/legacyNodeData.ts` now
  decides `legacyPins` from saved settings and wires in both load paths (file import and IndexedDB
  restore); the dead `migrate()` is gone. Plus "Output as" / "Input as" gating. Checked in Chrome
  through `importFlow`. **Ship as 1.7.1** on the maintainer's word.
- **Palette essentials (maintainer request):** `CategoryMeta.essentials` / `defineCategory({essentials})`;
  Inputs: Trigger, Audio Input, Knob, Webcam; Outputs: Audio Output, Main Output (the maintainer's
  order). Listed first, tinted with the category colour, starred, "(essential)" in the aria-label;
  `withEssentialsFirst` in `stores/nodes.ts`; test in `tests/unit/registry/palette-sections.test.ts`.
- **Audit:** `docs/agents/AUDIT_2026-11-30_1.7.0.md`: 2 fixed, 7 open and ranked (CONDUYT
  DHT/Encoder offset bug from SDK vs firmware, swallowed pin errors and the A0 mapping, Stop dropping
  hardware cleanup, NeoPixel brightness, Datastream read, legacy poll, postfx rebuild key), plus
  project state: per-node migration unwired, two-tab delete/overwrite bug (cause found: no cross-tab
  coordination + `saveAllFlows` writes every in-memory flow), 2.4 MIDI / 2.5 Scheduler skipped with no
  reason recorded, subflows still dead, old roadmap Phase 10/11 leftovers.
- README roadmap paragraph and the parity plan §7 ("As shipped") are current.
- Issue #1 (Termux): fixed since 1.3.0; rechecked; reply not posted (maintainer's call).
- Leftover flows in the dev browser's store (Env check, leak-check-2/3, Test Pattern…) came back via
  the two-tab bug; not deleted (some may be the maintainer's).

**Next:** a fresh session reviews everything and writes a refined, prioritized plan (kickoff prompt
given to the maintainer), reconciling `plans/MASTER_PLAN.md` (README phases 0–11: Phase 10/11 never
closed), `plans/ROADMAP_2026-06-28.md`, and `plans/NODE_PARITY_PLAN_2026-11.md` (§11).

## 2026-11-29: Node parity plan, Phases 0–4 (branch `node-parity`)

Working through `docs/agents/plans/NODE_PARITY_PLAN_2026-11.md` §5 in order; §11 tracks each item.
One commit per finished item. Do NOT merge; merging deploys latch.design.

**(Superseded by the entry above.) 1.7.0 is released** (branch `phase-5` pushed and squash-merged on the
maintainer's word; 1.6.0 was PR #10, 4efe1eb). 1.7.0 carries **5.1 render-3d effects** (tone mapping,
exposure, Bloom / DOF / AO / Vignette; `services/visual/postfx.ts`; example Firefly Bokeh), **5.2
Environment** (studio / sky with sun shadows / HDRI; example A Day Goes By), and the **CONDUYT
category** the maintainer asked for (12 nodes on one shared board connection; plan note above 5.1).
Issue #1 (Termux EBADPLATFORM): fixed since 1.3.0 by the stubs; rechecked 2026-11-30, no required
package in the lockfile excludes Android and esbuild/rollup ship android-arm64 (npm --os can't
emulate the hard-dep check, so not verified on a device). Next: 5.3 camera modes, 5.4 clips, 5.5 formats,
5.6 geometry, 5.7 picking. Found, not fixed: with two LATCH tabs open on one origin, a flow deleted in
one comes back (the other tab seems to write its stale list back); deleting then reloading a single tab
is fine. Merging or pushing only on the maintainer's word. Hand
tests still owed by the maintainer: every CONDUYT node on a real board (datastream reads especially), Looper with a mic, SFZ with a real library, Key Detect on songs,
Audio Code on live input, Open/Save File in the desktop app's native dialogs, a CONDUYT board, a
Stream Deck, Show Guardian with a failing camera.

Per item (for whoever continues the plan): verify the plan
against the code, co-located tests, `npm run typecheck` + lint + `npm run test:unit` (commit only
when all three are clean), `npm run docs:nodes` + `docs:llm`, bump the README/CLAUDE.md count, a
Chrome-tab check (drop, wire, play, stop, delete; clean up the test flow from the store, then
IndexedDB), then the plan's item note + §11 row, CHANGELOG "Unreleased" and this log. Waiting on
the maintainer's hands/ears: listed under each phase below.
- **E0** (0b2f294): deleted shader/effect nodes free their render targets.
- **E2:** `@hackbuild/models` 0.2.3, `weights` 0.1.3, `ai-env` 0.1.2; `meyda` removed (nothing
  imported it). Chrome: probe, weight store, fit labels OK; cached depth-anything-v2-small ran
  through the worker. To run an AI node in a check, load its model in the Model Manager first
  (the node says "Model not loaded" otherwise); `runtime.start()` alone doesn't start the engine,
  press Play.
- **E14:** `scripts/thirdPartyLicenses.ts` writes `THIRD_PARTY_LICENSES.txt` on `vite build` and
  `electron-vite build` (35 packages incl. worker deps + OpenCV.js + bellows-voice notices);
  allow-list fails the build on GPL/AGPL/LGPL/MPL/SSPL/Prosperity/NC. Settings → About shows it in
  place; Help has the only link to /settings. Dev has no file (Settings says so). Checked on
  `vite preview` in Chrome. `tsc -p tsconfig.node.json` has 3 old errors in electron.vite.config.ts
  (not part of `npm run typecheck`).
- **E6:** `npm run docs:nodes` (= nodeDocs.test.ts with `-u`) regenerates docs/nodes between
  markers; hand notes go in `<!-- notes: id -->` blocks. After ANY node definition change, run it
  or `test:unit` fails on the stale page. New pages: clasp.md, devices.md, opencv.md.
- **E7:** pointer service + Shadertoy `iMouse` (press frame latched in `renderer.setTime`). Known
  edge: the Shader Editor modal's preview calls `setTime` on the same renderer with its own clock,
  so while it animates a click's one-frame `w` flag can be missed. Chrome: drag moved the light,
  held press drew rings at the press point, node didn't move; deleting Main Output detaches.
  Scripted PointerEvents can't be captured (fixed: capture errors no longer throw).
- **E8:** effect schema (select/bool/color[], generator, passes) + `services/visual/fx/` glob.
  Browser checks after edits: the dev server keeps serving `?t=` URLs for modules it hot-reloaded,
  even after a page reload, so read the importer's served source
  (`fetch('/src/.../shared.ts')`) for the exact `ThreeShaderRenderer.ts?t=…` URL and import that.
- **E3:** capabilities + Electron permission work. Maintainer chose the own screen picker
  (plan §9 decision 8). Desktop check recipe: `npx electron-vite dev -- --remote-debugging-port=9229`,
  then Runtime.evaluate over CDP with `userGesture: true` (renderer root is src/renderer, so import
  `/utils/platform.ts`, not `/src/renderer/...`). HID cancel resolves `requestDevice` with `[]`.
- **E9:** output surface + `blitToCanvas`. Engine GC (all node state) runs only on graph
  changes while running or at the next Play, so a node deleted while stopped is freed then.
  Output windows (2.2) must close on delete while stopped, so they need their own trigger.
  Don't press Play in the maintainer's own "Untitled Flow" during checks (webcam + audio).
- **E10:** keep-awake holds + worker clock + `engine.tick()` + per-flow `runInBackground`
  (status bar). Maintainer left the background pattern to me; plan §9 decision 9 records it.
  Electron's CDP lacks `Browser.setWindowBounds`, but the dev window is usually covered, so the page
  is genuinely hidden: use that to measure (scratchpad script pattern in the plan row).
- **Test-flow cleanup:** `flowsStore.deleteFlow` alone leaves the flow saved. Use
  `flowStorage.delete(id)` too (plan §10 corrected). Pre-existing scratch flows `leak-check`,
  `leak-check-2`, `leak-check-3` (from the E0 session) are still in the web library; left for the
  maintainer.
- **E5:** widgets + `NodeSpec.actions`. To check a widget before any node uses it: register a
  temporary definition with `nodesStore.register(def)` and its actions with `registerNodeActions`
  (import the URL NodeView's served source uses), add it to a scratch flow, click for real. A reload
  drops the temporary definition.
- **E4:** Control Panel in flows. Bug found and fixed in the browser: autosave fires only on the
  active flow's dirty flag, so the one-time import (touching 7 flows) saved one; startup now saves
  all dirty flows before setting `latch-control-panel-in-flows`. Any code that dirties a
  non-active flow must save explicitly (or call `debouncedSave`). The maintainer's 28 tiles were
  re-imported and verified after two reloads.
- **E1:** three 0.187 + @types/three 0.187; no code changes; smoke of 12 examples clean. E11–E13
  moved to Phases 2–4 (plan allows). **Phase 0 is done; next is Phase 1 (1.1 feedback and frame
  delay).** Smoke recipe: `ui.requestOpenSnippet(id)`, Play, read the output surface
  (`peekOutputSurface`) for content, Stop; delete the flows with `flowStorage.delete` + store.
- **Phase 1.1:** `feedback` + `frame-delay` (+ Echo Tunnel). `compileFxMaterial` in visual/shared
  is the per-stage compile cache for custom executors. Next: 1.2 texture pack (fx files per effect).
- **Phase 1.2 (in progress):** geometry batch done. Per effect: `services/visual/fx/<name>.ts` +
  thin node folder (generated from a JSON spec by a scratchpad script; same template every time) +
  3-line test via `tests/helpers/fxNodeTest.ts`. Real compile + 1080p timing in Chrome:
  `(await import('/src/renderer/dev/fxCheck.ts')).checkAllEffects()` (~0.1 ms/pass so far).
- **Three gotcha found by Pixel Sort:** a uniform the shader declares but that isn't in the
  compile-time uniform defs (first set on a later draw) is never uploaded. three builds the
  program's uniform list at compile. Node-driven uniforms go in the preset with `hidden: true`.
  (Back-to-back draws of one material do upload changed values; checked in r187.)
- **Phase 1.2 done.** Next: 1.3 inputs (pointer, device-motion, screen-capture, clock, location,
  keep-awake). They build on E3 capabilities, E5 actions (`button` + `NodeSpec.actions`) and the
  E7 pointer service. `clock` sunrise/sunset needs `suncalc` (BSD-2, picked up by E14 notices).
- **Phase 1.3 in progress: Clock, Mouse & Touch, Phone Motion done** (6456c39, df8f585, c10b7b6).
  - Clock: `services/time/sun.ts` is the only `suncalc` import (pinned 2.1.4); times are local
    decimal hours, so tests compare day length, not clock hours (they pass in any time zone).
  - Mouse & Touch: `services/input/pointer.ts` now has two trackers, output surfaces and the whole
    window (`acquirePagePointer`, listeners only while held). Click compares a press counter, so
    presses made before the node existed aren't counted.
  - Phone Motion: `services/input/motion.ts` (`acquireMotion`, `requestMotionPermission`). Shake
    fires only on a *new* reading and starts from the current event count (a stale reading
    re-fired it twice in the Chrome check). Checked with synthetic events only: **needs a real
    phone**, especially the iOS permission prompt.
  - Maintainer report: "Allow motion did nothing". On desktop Chrome (and Android) there is no
    permission to ask, so the action finished silently and Status only updates while playing.
    Fix: a node action may now return a message (`NodeAction` returns `string | void`); the button
    widget shows it under itself (`role="status"`, wraps without widening the node via
    `contain: inline-size`). Phone Motion says granted, denied, or "nothing to allow here".
  - Browser-check note: `flowsStore.addNode(type, pos, data)` without `data.label` shows the type
    id in the header (the palette passes the name). It's the test script, not a bug.
  - Screen Capture: the share lives in `screenShareState` (stopped on Stop sharing, the browser's
    own stop bar via the track's `ended`, flow Stop and delete). Picking while stopped carries
    into Play (Play doesn't clear node state). Frames go through `resolveEffectSource` (canvas
    copy; video textures sample black). Audio is a `Tone.Gain` over `createMediaStreamSource`.
    Chrome-checked with a canvas + oscillator stream swapped in for `getDisplayMedia` (the
    native picker can't be driven); **the real picker, and the node in the desktop app, need a
    hand test** (E3 already verified the desktop chooser itself). Messages name the surface from
    `displaySurface`, because track labels are internal ids.
  - Gotcha: after editing a node.ts, hot reload re-registers its actions but the running engine
    keeps the old module's lifecycle list, so Stop seemed not to clean up. Do a full reload before
    testing cleanup.
  - Fixed (existing bug): the Webcam node never stopped its camera. `webcamUseState` tracks the
    Webcam nodes using the shared capture; the last one to stop, be deleted or be turned off
    stops it. Chrome-checked with a stand-in camera stream. Still open: changing the Device
    control doesn't switch cameras until the next start.
  - Location: web only (E3 reports geolocation false in Electron). Watches position while the
    flow runs (the browser asks on first run, like Webcam); Precise restarts the watch with high
    accuracy; cleared on Stop and delete. Clock gained `latitude`/`longitude` inputs, so Location
    wires straight in. Chrome-checked with a stand-in `navigator.geolocation` (the real prompt is
    yours to answer): Location → Clock gave Phoenix's 07:13 / 17:21.
  - Keep screen awake: `services/output/wakeLock.ts` (refcounted `holdScreenAwake`, re-asks on
    `visibilitychange`), held by Main Output's executor while `keepAwake` is on and the flow
    plays; sun button in its footer (hidden where E3 says no wake lock). Real Chrome lock
    verified on, then off on Stop and delete. Personas are a fixed list (`SNIPPET_PERSONAS`).
- **Phase 1.3 done.** Example Light Painter (Mouse & Touch → Shape Texture → Feedback, Clock's
  minute tick wipes it, Keep screen awake on).
  - Desktop keep-awake (maintainer approved, 2026-11-29): `src/main/power.ts`, one
    `prevent-display-sleep` blocker per window behind `power:keepAwake` (boolean only, trusted
    sender via `handleTrusted`), released by main on reload, navigation, crash or close.
    `electronAPI.power.keepAwake`; `wakeLock` capability is true in the desktop app when present.
    Verified in the real app with `pmset -g assertions` (PreventUserIdleDisplaySleep 1 while
    playing, 0 after Stop, delete and reload). Tests: `tests/unit/main/power.test.ts`.
- **Desktop top bar fix (maintainer report).** At 1400px the right end (Help, GitHub) ran off:
  the macOS app pads the header 80px for the window buttons but the breakpoints measured the
  window. `AppHeader.vue` now uses container queries on the header's own content width
  (breakpoints = old window widths minus the web padding, so the browser layout is the same);
  the label breakpoint moved up to 1360 (labels overflowed 6px at 1344); a long flow name
  ellipsizes instead of pushing. Measured in the app from 800 to 1600px: no overflow.
  Scratchpad helpers `fit.mjs` / `shot.mjs` measure and screenshot the desktop app over CDP.
  - Hand tests owed: Phone Motion on an iPhone and an Android phone, Screen Capture's real picker
    (browser and desktop app), Location's real prompt.
  - Next: 1.4 control pack (random kinds + index, counter step input, changed deadband, chance,
    repeat, histogram, cue-list).
- **Phase 1.4 done** (cdcd533, 2a03f0d + example). Random kinds live in
  `registry/math/random/logic.ts`; `executors/math.ts` is gone (Random wasn't in the public-export
  contract). Counter reads its Step input by hand: `registry-integrity.test.ts` calls executors
  with a bare context that has no `ctx.num`. No Markov node exists, so Histogram counts → Random
  weights is the "learn" path. Cue List doesn't claim a cue before the first Play (a test caught
  Play never firing the first cue). Gotcha: my one-liner committed despite a failing test once;
  commit now only runs when the suite output has no FAIL.
- Also this session: desktop keep-awake (aab0acf), desktop top bar fix (62f203e), Webcam camera
  stop (be10c7d).
- **Phase 1.5 done: docs reorganised, LLM reference.** This log now lives at `docs/agents/HANDOFF.md`;
  plans, audits, strategy, handoff and archive moved under `docs/agents/` unchanged inside (the
  stale June root `HANDOFF.md` is `archive/HANDOFF_2026-06_root.md`). Public index: `docs/README.md`.
  - `npm run docs:llm` regenerates `docs/LLM_REFERENCE.md`, `public/llms-full.txt`, `public/llms.txt`
    (`utils/llmReference.ts`; examples are gallery snippets via `snippetToDoc`; option lists cut at
    16). Its test also pins the README's "N built-in nodes"; update README when nodes are added.
  - The move script (scratchpad) normalised `./x.md` links to `x.md`; that churn was reverted, so
    only real path changes remain. Four broken links in old plans pre-date the move.
  - Next: Phase 2 (2.1 recording).
- **Maintainer requests (2026-11-29, during 2.1):**
  - Palette: a node can be listed under more sections with `alsoIn` (home stays `category`; search
    shows each node once, in its home). Outputs now also lists Audio Output, MIDI Output, Thermal
    Printer, Texture Display; Inputs lists Video Player, Audio Player; Audio Input is also under
    Audio, Webcam and Screen Capture under Visual, MIDI Input under Connectivity. Test:
    `tests/unit/registry/palette-sections.test.ts`. Docs show "Also listed in".
  - `cv-blur`, `cv-background-subtraction`, `cv-optical-flow` were categorised Visual; now OpenCV.
    Blob Track (classic vision, not OpenCV) is also listed under OpenCV.
  - FFmpeg (wasm) nodes added to the plan as 4.8, investigate first (x264 is GPL; ~30 MB core).
- **2.1 in progress:** recorder service + Main Output Record done (9ac5988). A MediaStream
  destination fed only silence gives Chrome's MediaRecorder no audio frames → empty file; the
  stream carries a ConstantSource(0). Browser checks swap `setSaveFile` so nothing downloads.
- **Phase 2.1 done** (9ac5988, 2ce751e, 01f8c67 + video-player routing). Node actions get
  `(nodeId, controls)`; NodeView passes its `values` (node.ts can't import stores: the eager glob
  cycle, `node-import-hygiene.test.ts`). Button-only rows render side by side with one message
  line. `createMediaElementSource` once per element: cached in a WeakMap. Browser checks: swap
  `setSaveFile` (import recorder.ts by the URL in the node's served source), make test media in
  the page (canvas + oscillator → MediaRecorder → blob URL). The README node count is pinned by
  a test: bump it with each new node. Next: 2.2 output windows, fullscreen, perform mode (Electron
  popup handler is security-relevant: only what the plan states).
- **Phase 2.2 done** (812ab89 output windows, 17f6fe5 desktop policy, + fullscreen/perform).
  - Desktop CDP helpers in the scratchpad: `cdpt.mjs editor|output '<expr>'` picks a target by URL
    (the output page is its own target). Electron's CDP lacks `Browser.getWindowForTarget`, and
    `Page.bringToFront` can't surface a window while another app is active, so "editor covered"
    was simulated by overriding `document.hidden` + dispatching `visibilitychange` (the engine's
    real pause path). A hidden editor's timers throttle hard: long polling loops stall there.
  - Shutting the dev app down: `pkill -f "lumencanvas/latch/node_modules/electron/dist"` (not a
    bare `Electron.app` pattern).
  - Extension-driven clicks don't get `requestFullscreen` granted; the overlay/perform fallbacks fill
    the window instead. Real fullscreen wants a hand test, like the Window Management placement on
    a second screen (needs two displays).
  - Next: 2.3 presets and scenes (needs E4 + E12; E12 = fileFormat additive keys, no version bump).
- **E12 + Phase 2.3 done** (b118b54 override layer, + presets/scenes). Overrides apply in both
  execution modes; the default mode is `full`, so pure-skip tests must `setExecutionMode('dirty')`.
  `canonicalFlow` and `normalizeV2Doc` build the flow section from known keys: a new flow key must
  be added to both (plus `flowStateToDoc`, `docToFlowState`, usePersistence, PersistedFlow) or it
  silently vanishes on export. Phase 2 is complete; next is Phase 3 (audio), which starts with E11.
- **Maintainer request (2026-11-29), added to the plan as 1.5:** after the control pack, update all
  docs, move agent-only notes (handoffs, audits, plans, logs) to their own folder, and write a
  generated public LLM reference so an agent can build flows knowing every node.
- **Phase 3, 3.1–3.4 done** (f27fef3 mixer/panner/noise, 45afa23 sampler, 15fca40 looper,
  c00c3d3 SFZ, d62c885 tap + analysis). Notes for whoever continues:
  - Worklets load from blob URLs (pcmCapture, looper, tap all follow the same `loadModule(ctx)`
    pattern, re-loading on a new audio context). The tap transfers blocks over the port instead
    of the plan's SharedArrayBuffer (no isolation needed).
  - `services/audio/analysis.ts` imports bellows statically, so nodes load it with a dynamic
    import inside `ensureTapped`; keep bellows out of node.ts value imports.
  - Node tests for tapped nodes use `tests/helpers/fakeTap.ts` (real analysers, fake worklet).
  - SFZ folders are held in memory per session (a saved flow keeps URLs only).
  - Commit guard is now tests + lint + `npm run typecheck` (a test-file type error got through once).
  - Needs the maintainer's ears: looper overdub feel with a mic, SFZ with a real multi-sample
    library (Salamander), key-detect on real songs.
- **Phase 3 complete** (6cc0d69 note-pattern, 0362939 workstation WAV export, aa28a7a audio-code).
  - Note Pattern's parser is ours (`utils/patternParser.ts`), not bellows combinators (whole-step only).
  - `b.render()` replays EVERY clock callback: any future clock user must branch on `b.rendering`
    (the Workstation plays into a per-render cursor) or a render will move its live state.
  - Audio Code is a code node (CODE_NODE_TYPES 'audio-code'); its `AudioCodeNode.vue` wraps
    FunctionNode, which now reads title/ports/starter code from the definition. New custom-component
    nodes must be added to `tests/unit/registry/custom-node-components.test.ts`'s pinned lists.
  - Needs the maintainer: Audio Code feel on real input; WAV export of a long song on a slow machine.
  - Next: Phase 4 (4.1 formats: csv/xml/yaml/html-select).
- **Phase 4.1 done** (b53fd6a CSV, XML, YAML, HTML Select).
  - New deps: papaparse, fast-xml-parser, yaml (+ @types/papaparse); `npm audit` totals unchanged.
    They load lazily through `services/data/formats.ts` (`formatLib(kind)` returns null until
    loaded; node tests `await loadFormat(kind)` first), then run synchronously; `memo(slot, keys)`
    skips re-parsing unchanged input.
  - happy-dom executes `<script>` in DOMParser documents (browsers don't): HTML Select's
    "page never runs" guarantee is checked in Chrome, not in unit tests. happy-dom also accepts
    some selectors browsers reject.
  - `pairsWith` of the format nodes omits `split`/`file-open`/`file-save`: add them when 4.2/4.3
    land (pairsWith must name existing nodes).
- **Audit of Phase 3 + 4.1 (2026-11-30; 29de6cf, the next commit):** 14 fixes, record in
  `docs/agents/AUDIT_2026-11-30_PHASE3-4.1.md`. The ones to remember when writing new code:
  - An AudioWorkletProcessor that returns true from `process()` stays alive after disconnect
    (proven in Chrome). Every worklet needs a dispose message that makes it return false (pcm tap,
    audio tap, looper and audio code all do now).
  - Tone: a playing source keeps the buffer it started with (swap + `restart` at the playhead);
    `seek()` keeps the old end time (use `restart`); a looping `start()` begins at loopStart;
    Reverse flips the buffer, so loop points/offsets are in flipped time.
  - Write Tone params with `setParam` from `registry/audio/shared.ts`, never `x.value !== v`
    (dB read-backs rarely match exactly, so that writes every frame).
  - Anything parsed from flow text that can multiply work (patterns) needs a size bound: imported
    flows only prompt for code nodes.
  - Browser check of a worklet's life: wrap `Tone.getContext().createAudioWorkletNode` to add a
    message counter to new ports, then Stop and count (a MessagePort prototype hook misses them).
    Two edges into one Audio Output `audio` input: only one is connected, so test one source.
  - No `timeout` command on macOS: a probe run wrapped in it silently does nothing (exit 127).
- **Phase 4.2 done** (cacfa74 Split, Join, Batch). An item "arrives" on a wired Add trigger, else on
  each change of the value (`registry/data/sequenceHelpers.ts`); `ctx.inputs.has(id)` = wired.
- **Phase 4.3 done** (b85a49d Open File, Save File). browser-fs-access, lazily; pickers only from
  node buttons (a click); files/handles per node for the session (module maps cleaned by a
  `defineLifecycle` gc, not on Stop). Desktop: `fileSystem` granted to our origin for files only
  (`fileSystemAllowed`, security.ts). Browser checks stand in `window.showOpenFilePicker` /
  `showSaveFilePicker`; the save fake must return a real `WritableStream` and the handle needs
  `getFile()` (browser-fs-access checks it before writing in place). Swap `setSaveFile` BEFORE any
  Save trigger fires or it downloads for real. Hand test: both nodes in the desktop app's native
  dialogs. Desktop dev renderer URL is `http://localhost:5174/#/` when 5173 is taken.
- **Phase 4.4 done** (Store). Dexie is now at **version 3** (`store` table); any future table is
  version 4. A node finds its flow through `scopeFor()` in `services/data/store.ts` (lazy flows
  store). Triggers in node tests fire on the rising edge: alternate 1/0 between pulses.
- **E13 + 4.5 done** (Catch Errors). `engine/errorEvents.ts` gets every node's error each frame from
  the engine and emits only changes; subscribe with `onNodeErrorChange`.
- **4.7 CONDUYT Board done.** Ports are chosen from the node button and kept per node for the session
  (`services/hardware/conduyt.ts`); the connection is node state. conduyt-js 1.0.0's API differs from
  the conduyt skill's 0.2.1 notes only in details: read the dist `.d.ts`. Needs a real board test.
- **4.7 Stream Deck done.** Browser-check traps found doing it: the first dynamic import of a new
  npm package makes Vite re-optimize and reload the page mid-check (re-run after it settles);
  `setActiveFlow` on a flow not loaded in the store is a no-op, so ALWAYS check `activeFlow.name`
  before pressing Play (one Play ran the maintainer's own "Untitled Flow"; it was stopped at once,
  nothing changed). Anything that looks for devices from an executor must back off, not poll per
  frame.
- **Examples (maintainer asked for genuinely interesting ones):** Pattern Garden, A Year of Weather,
  Crushed Strings, Loop Station in `data/flow-snippets-gallery.ts`, each played in Chrome. Building
  them found two real bugs (828beab): Tone's `addAudioWorkletModule` loads only the FIRST module per
  context (now `services/audio/worklets.ts`), and the Looper dropped triggers while starting.
  Lesson: check a new audio node in a page where another worklet node already ran. Snippet checks
  (`starter-flows.test.ts`) catch bad ports, but a boolean can't feed a trigger input (use Gate).
- **Second audit (2026-11-30): 14 fixes**, recorded at the end of
  `docs/agents/AUDIT_2026-11-30_PHASE3-4.1.md`. To remember:
  - Anything kept per node beyond Stop (files, handles, ports, devices, Store scopes) must be keyed
    with `resourceKey()` from `services/flowOfNode.ts` (flow + node) and GC'd with `resourceAlive()`:
    imports keep node ids, so a bare node id lets an imported flow borrow another flow's resource.
  - Debounced writes need a maximum wait and a flush on Stop/pagehide.
  - A library's connect() may open a port before its handshake: close on failure.
  - Someone else may be using LATCH in another window of the same Chrome profile (flows appear in
    IndexedDB mid-session): only ever delete flows by the exact names the checks created.
- **4.8 FFmpeg first nodes done** (Convert, Trim, Probe; GIF Maker example). The GPL core loads from
  jsdelivr into Cache Storage on first use (~31 MB). Pickers now await the flows store
  (`resourceKeyAsync`), so the first button click after a reload works (found by the example).
  Next: Phase 5 (3D), or the rest of 4.8 (frames-to-video, command) if wanted.
- **Third audit (2026-11-30): 10 fixes** (FFmpeg cancel/copy/verify, per-session flow tokens in
  `resourceKey`, Choose-without-writing, Stream Deck owner); record at the end of the audit doc.
- **Release prep (1.6.0):** a production preview caught the new FFmpeg download check rejecting good
  downloads: jsdelivr compresses, so Content-Length is the wire size. Size is now only checked for
  uncompressed responses. Lesson: test downloads on a fresh origin (no cache). Examples added this
  round: Orbiting Sound, Show Guardian, Show Settings in YAML, Hardware Sketch, Stream Deck Synth (the
  last three need hardware or a camera: checked structurally only). zsh: write `${ref}:path`, not
  `$ref:path` (`:s` is a history modifier).

## 2026-11-25 (later 156): Fit in node model selects; Electron check

- Node model selects now say "· won't run here (needs webgpu)" or "· slow here (CPU)". Options
  built before the probe are relabelled in place when it answers (`getModelSelectOptions`,
  `AIInference.ts`); test `select-fit.test.ts` mocks a no-GPU probe.
- Electron dev (`npx electron-vite dev -- --remote-debugging-port=9229`, driven over CDP): renderer is
  cross-origin isolated with WebGPU; the weight store opens on OPFS; SlimSAM downloaded through it
  and ran on WebGPU fp16 (6.9 s); the workstation played (Strike, −13…−27 dB). A background window
  throttles rAF (fps 0 until `Page.bringToFront`) but bellows keeps time on the audio thread.
  Dev serves the renderer from http://localhost:5174, so the packaged `app://` origin is still
  unverified.
- WAV export of a seed deferred: `b.render()` replays every clock callback on the shared kernel, so
  it needs its own offline path.

## 2026-11-25 (later 155): Workstation: bellows moods, Seed Band example

- Added the bellows workbench moods (`apps/workbench/src/lib/composer.ts` MOODS: EMBER, DRAW,
  TEMPER, BILLOW, QUENCH, STRIKE) as styles: their engines, modes, tempos, swing and Euclidean
  pulses (keys → lead, chime → arp, pad → chords; texture not carried over). New scales
  `harmonic minor` and `minor pentatonic` (harmonised in natural minor; lead/arp snapped to five
  notes). New `drums: 'kit'` driven by one pulse count, like the workbench kit.
- Bass/Lead Note outputs now hold the last note heard.
- Example `seed-band` (gallery, Music & sound): workstation → audio out; kick/snare → envelopes,
  lead → hue, intensity → smoothed energy, into `SEED_BAND_GLSL`. Verified playing in Chrome
  (visual envelopes peak 0.99/0.89; Strike at 126 BPM, −17…−23 dB, no errors).

## 2026-11-25 (later 154): What's left (state of PR #8)

PR #8 (`more-examples`, Release 1.5.0) holds all of this session's work. Do NOT merge; merging
deploys latch.design.
- **Workstation:** awaiting the maintainer's listening feedback (Seed Band example added). Optional: per-part instrument pickers, WAV export of a
  seed (`b.render`).
- **AI (optional):** measured sizes and pinned SHA-256 (`sha256For`)
  from the weight store; Phase 2b (MediaPipe worker) only after profiling; Phase 5 extras (wllama,
  Prompt API, Whisper turbo / Moonshine, Kokoro "Speak (neural)", model2vec embed).
- **Unverified:** the packaged Electron build (`app://` origin; dev renderer verified) and the relay there;
  Safari/Firefox; `capture_output` end to end (needs a person); hardware nodes (Muse, printer,
  Buzz); two tabs sharing one download in LATCH.

## 2026-11-25 (later 153): Bellows Workstation

- Asked for after "Generative Festival sucks": seed → music with Markov melodies, Euclidean rhythm,
  several instruments, "but better".
- `services/audio/workstation/composer.ts` (pure, tested in `workstation-composer.test.ts`): seeded
  streams (mulberry32 per label), Bjorklund `euclid`, order-n `Markov`; `plan()` picks key, mode,
  tempo and one of three forms; `compose(seed, opts, cycle)` writes every bar: functional-harmony
  Markov progression per section (B lifts to IV/vi, cadence back home), voice-led chords, melody
  motifs (Euclidean rhythm + order-2 Markov over scale steps trained on a contour corpus, strong
  beats snapped to chord tones) in A A' B A phrases, Euclidean kick/hat/ghost/bass grooves, fills,
  chromatic bass approaches. `cycle` keeps the song and varies details.
- `workstationManager.ts`: one bellows preset voice per part on the shared kernel, `b.clock.at('16n')`
  scheduling, energy-gated arrangement (`style.enter`), hits handed to the executor when audible.
  gc/disposeAll registered; kernel client counted.
- `registry/audio/bellows-workstation/node.ts`.
- Verified in Chrome: lofi then house switched live, master −10…−29 dB while playing, kernel
  released on Stop. Not judged by ear; nobody listened yet.
- Not done: replace the Generative Festival example with a workstation flow; per-part instrument
  pickers; render/export of a seed.

## 2026-11-25 (later 152): AI Phase 5: weights cache

- `services/ai/weightCache.ts`: `weightStore()` (memoized `openWeightStore`), and
  `transformersWeightCache(store, {legacy, onProgress})` used as `env.customCache` in `ai.worker.ts`
  (both lanes). Old `transformers-cache` entries are read first; no re-downloads.
- `modelInventory` lists and deletes store entries too; worker clearCache evicts the store.
- Verified in Chrome (OPFS): fresh download, interrupted-then-resumed 393 MB file whose SHA-256
  equals the Hub LFS oid, 206 from HF, old-cache load. Details in the plan's Phase 5 result.
- Next: the bellows workstation (memory: bellows-workstation-next). Optional AI Phase 5 items remain.

## 2026-11-25 (later 151): AI Phase 4: one Model Manager

- `services/ai/modelInventory.ts`: `modelUsage(flows)`, `listStoredModels()` / `deleteStoredModel()`
  (Cache API, grouped by HF repo), `MEDIAPIPE_MODELS`, `modelFacts()` (shared with
  `RuntimeStatus.vue`'s prompt). Last use lives in `modelStorage.ts` (`markModelUsed`, called on
  load by AIInference and WebLLMService) to avoid an import cycle.
- `AIModelManagerModal.vue`: filter chips, "downloaded / used in" line per card, MediaPipe card,
  "Downloaded models" list with delete and "Free N unused".
- Verified in Chrome: real cache (2.1 GB over 7 repos), filters, delete. Tests: model-inventory (5).
- Next: Phase 5 (`@hackbuild/weights`), then the bellows workstation.

## 2026-11-25 (later 150): AI Phase 3: Segment Anything, LFM2-VL, depth data, eased boxes

- **Segment Anything node:** `registry/ai/segment-anything/node.ts`.
  - Worker: the `mask-generation` task loads `SamModel` and keeps the image embedding on the pipe.
    The `segment` infer picks the best-IoU mask.
  - Service: `aiInference.segment()`.
  - `segmentState` has dispose and gc in shared.ts. `_display` drives the node preview.
  - The worker gets a copy of the ImageData (pixels are transferred zero-copy; the original builds
    the cut-out).
- **LFM2-VL:**
  - Spec with a GPU-only ladder.
  - The worker loads it with `AutoModelForImageTextToText` and calls the processor images first.
  - SmolVLM gets `repetition_penalty: 1.3`.
  - `commercialOf('lfm…')` returns 'unknown', and its badge reads "commercial use limited".
- **Depth `depth` data output; `easedBoxes` in `runLiveDetection`.**
- **Verified in Chrome:** a SlimSAM cut-out on WebGPU, an LFM2-VL caption on WebGPU, and the preview.
- **Next:**
  - Phase 4 (one Model Manager: families, filter by capability, storage, flows using each model).
  - Phase 5 (`@hackbuild/weights` cache once its transformers path checks out).
  - Then the bellows workstation.

## 2026-11-25 (later 149): AI Phase 2a: generative lane, live cadence; audit fix

- **Audit (quick):**
  - Missing-dtype 404s classify as `unknown`, so the ladder continues (verified against the
    transformers error text).
  - Fixed: a shared VLM reused by its second task now reports its real device (`usedByKey`).
- **`GenerativeLane`:** a second WorkerFacade over the same `ai.worker.ts`. `sendToWorker` routes by
  `GENERATIVE_TASKS`. setCache, clearCache and dispose go to both lanes.
- **Cadence:** `liveRunDue` / `liveRunStarted` / `liveRunFinished` in shared.ts.
  `tests/unit/executors/live-cadence.test.ts` (3).
- **Verified in Chrome:** Depth ran at 58 fps while SmolVLM loaded; the caption arrived after.
- **Next:**
  - Phase 2b (MediaPipe in a worker) only after profiling.
  - Otherwise Phase 3 (SlimSAM Segment node, LFM2-VL, depth worker output, detection
    interpolation), then the weights cache (Phase 5), then the bellows workstation.

## 2026-11-25 (later 148): AI Phase 1: model records, device ladders, fit, licences

- **Packages:** `@hackbuild/models` and `@hackbuild/ai-env` 0.1.1 (exact pins).
- **Records:** `services/ai/modelRecords.ts`.
  - `recordOf`, `ladderOf` (from `TASK_LADDERS`; VLM ids use the SmolVLM fp32-encoder ladder; WebLLM
    uses a webgpu q4f16_1 rung), `parseSizeMB`, `commercialOf`, `licenceBadge`.
  - `getAiEnv` (probe, cached), `rungsFor`, `fitFor`.
  - Optional `ladder` / `sizeMB` / `sizeSource` on `defineModel`. The WebLLM specs got licences.
- **Worker:** `handleLoad` walks `options.ladder` with `walkLadder` and replies `{used, failures}`.
- **Main thread:**
  - `loadModel` sends `rungsFor(model, env, cpuOnly)`. ModelInfo gains `precision` and `fallbacks`.
  - `_useWebGPU` defaults to true and persists as `aiPreferCpu` (the old `aiUseWebGPU` is not read).
  - `webgpu.ts` and `checkWebGPU` both use the ai-env probe.
- **UI:**
  - The Manager shows fit and reason, a licence badge, and "Running on the GPU (WebGPU), fp16." The
    toggle is now "Use GPU".
  - The RuntimeStatus prompt shows the licence, badge and a fit warning, and resolves the Manager's
    default.
  - New agent tool `latch_list_models` (37 tools).
- **Tests:** `model-records.test.ts` (6).
- **Verified in Chrome:**
  - Depth v2 on webgpu fp16.
  - SmolVLM on webgpu (vision fp32 / decoder q4) with a better caption.
  - The probe: webgpu + f16, 16 GB, 7.2 GB budget.
- **Next:** Phase 2, the hub in the worker and MediaPipe in a worker.

## 2026-11-25 (later 147): AI plan approved, Phase 0 done

- **Decisions** (plan §5):
  - Depend on `@hackbuild/*`.
  - MediaPipe stays on 0.10.32.
  - Offer every model, with licence badges.
  - Keep Image Captioning and VLA as separate nodes.
  - Switch to the hackbuild weights cache once it is verified.
- **Phase 0** (`docs/agents/plans/AI_MODELS_PLAN_2026-11.md` has the result section):
  - **Captioning:** the image-to-text default is SmolVLM-256M (the BLIP specs are deleted; they
    return 401).
    - The worker keys VLMs as `vlm:<model>` with a per-task user set, so captioning and VLA share one
      load. `captionImage` on a VLM uses `vlmGenerate` with a "describe" prompt.
    - `derive.ts` now allows one model in several tasks (at most once per task).
  - **Default model:** `getDefaultModel(task)` follows the Manager pick, stored by catalog entry id.
    The node select keeps "Default — X", and the control description explains it.
  - **Manager:** state is keyed by task (fixes VLA).
  - **Progress:** the broadcast to every loading model is gone; progress is per request.
  - **Speech Recognition:** now declares `models:`.
  - **Pill:** RuntimeStatus shows WebLLM loads (`webLLMService.listLoadStates`).
  - **Depth:** in the catalog (v2 small default, ~27 MB at q4). It is gated through
    `reportModelNeed`.
  - **Live detector:** `runLiveDetection` has an optional `need`, used by the live detector, plus a
    test. D-FINE and RT-DETR are in the catalog. YOLO uses one `DEFAULT_YOLO_URL`.
  - **VLA:** its select comes from the catalog.
  - **Upgrades:** transformers 4.3.2 / ORT 1.31.0-dev (pins moved in `ai.worker.ts` and
    `protocol.ts`), web-llm 0.2.89. The ai-models baseline fixture was rebaselined on purpose.
  - **Verified in Chrome:**
    - The SmolVLM caption on a shader: "The image displays a black and green spiral pattern."
    - Depth v2 renders.
    - A depth load waited at 0% behind a running WASM caption: single-worker contention, which is
      the Phase 2 motivation.
- **Next:**
  - AI Phase 1: records, ladders and fit with `@hackbuild/models` and `ai-env`.
  - Then the bellows workstation (see the memory file and the entry below).

## 2026-11-25 (later 146): open fixes closed, AI models plan written

- **Desktop vs in-browser agent calls are now told apart** (`adapters/relay.ts`).
  - While the relay runs, `executeTool` is wrapped. A call carrying the relay iframe's AbortSignal
    leaves a 5 s mark under the tool name, which `takeRelayCall` claims in the WebMCP adapter.
  - Verified live: relay calls are logged `relay`, an in-page `executeTool` call is logged `webmcp`.
  - The polyfill hands tools its own signal, so a realm check inside the tool can't work.
  - It is a label only and grants nothing.
- **Agent Tidy** records as "Agent: Tidy graph" (the `labelPrefix` option on `useAutoArrange`).
- **The "Controls view hides Main Output" item was a false alarm:** that flow was empty at the time
  (the lost-edit bug, now fixed). `main-output` is a monitor tile.
- **AI plan:** `docs/agents/plans/AI_MODELS_PLAN_2026-11.md`.
  - It covers the current stack, 11 verified bugs, what `@hackbuild/*` offers (with maturity) and
    phases 0–5.
  - Phase 0 is the bug fixes plus the transformers 4.3.2 / web-llm 0.2.89 upgrades.
  - Five decisions for the user are in §5.
- **Next after the AI work (user request):**
  - The Generative Festival flow "sucks".
  - Build a proper **bellows music workstation**: generate music from a seed, with Markov melodies,
    Euclidean rhythms and multiple instruments, "but better".
  - Re-read the bellows docs and llmref first.

## 2026-11-25 (later 145): WebMCP audit + fixes, agent-built flows, four app bugs found by driving it

- **Audit (independent review of the agent layer, 13 findings), fixed:**
  - `registry.execute` re-checks mode, pause and the caller's AbortSignal after consent and queueing.
  - The consent prompt gets the signal and withdraws when the agent gives up. Verified live: a 60 s
    relay timeout came back as "Cancelled by the agent".
  - The queue waits on the tool's own promise (`settling`), so a timeout can't overlap the next call.
  - `waitsForPerson` tools have no timeout.
  - `import_flow` uses `importText(json, { untrusted: true })`: code policy is always disable, and
    there's no Trust-and-run path.
  - `assertSecretStaysHome`: an agent can't change a url/host/server/broker control or wire on a node
    that holds a saved secret.
  - Writing `REDACTED_SECRET` back is a no-op.
  - Numbers snap only to a declared step (`snapClamp(c, v, true)`). Without that, 0.25 s became 0 and
    analyser smoothing 0.85 became 1.
  - Checkpoints are kept only when a call actually changed the flow (`touchesGraph: false` on flow-tab
    tools), and they survive turning agents Off.
  - Relay start/stop race (generation counter). `set_transport` never leaves a pending start (checks
    `navigator.userActivation`).
  - `schema.ts` uses hasOwnProperty.
  - `untrustedOutput` on get_app_info and validate_flow.
  - "Allow for this session" also answers matching prompts already queued.
  - Tests: 4 new regression tests plus `reg.resetRateLimits()`; 19 agent tests, 3235 total.
  - **Not fixed:**
    - Desktop and in-browser calls are indistinguishable (both arrive via `document.modelContext`), so
      the consent text says "An AI agent".
    - `auto_arrange` is still labelled "Tidy graph".
- **Agent tools now install in App.vue** (they used to install only in EditorView). The editor lends
  `viewCenter`, `frame` and `dimensions` through `setAgentEditorEnv`. `initializeNodeRegistry()` is
  idempotent and also runs in App.vue.
- **Shader uniforms:** custom Shader code set by an agent derives `_dynamicInputs` at once
  (`shaderPortsFor`, the same as the shader editor's save), so build_graph can wire `u_*`.
- **Smaller agent fixes:**
  - `auto_arrange` and build_graph get measured sizes.
  - `get_runtime_state` reports `pageHidden` (the engine pauses on hidden tabs, so values freeze).
- **App bugs found by driving LATCH through MCP (all fixed):**
  1. Autosave saved only the active flow when its 2 s debounce fired. An edit followed by a tab switch
     within 2 s was lost on reload (this happened to an agent-built flow). It now saves every dirty
     flow, and saves the outgoing flow on switch, with live connections only for that flow.
  2. Controls-view PLAY/STOP called `runtimeStore.start()/stop()` (a label flip: LIVE at 0 fps).
     They now use the injected executionControls.
  3. A direct `/controls` load had no node registry (all types "unknown").
  4. Audio Analyzer smoothing 1 froze the FFT forever. It is now capped at 0.99 in the definition and
     the executor.
- **Still open:**
  - With zero exposed controls, the Controls view shows only its empty state and hides Main Output.
- **UI and content:**
  - Agent dropdown restyled in the app's language: teal header bar, mode cards, switch, terminal
    command block, offset-shadow buttons.
  - Frutiger Aero rebuilt:
    - The 3D bubble mask is blurred into domes and lensed over the sky (`AERO_BUBBLE_GLSL`).
    - Lake, flare, bokeh, and aurora driven by the pad's level.
    - 49 fps, up from 17.
  - `play-the-room` replaces `blob-cam` in `STARTER_FLOW_IDS`, using blob-track `style: 'invert'`.
- **Flows built by an agent over MCP, verified playing:**
  - Setup: a real MCP client through the relay against `npm run dev`. They are in the local library
    only, not in the repo.
  - **Generative Festival:** 71 nodes, 84 wires, built in one `build_graph` call.
    - Euclidean drums; progression pad, arp and bell lead; an L-system acid bass.
    - Voronoi→kaleidoscope with the mirror count per bar; a 32-sphere spectrum ring and a torus.
    - Kick→RGB split, clap→glitch, chord→hue, chord HUD.
  - **Art:** Airports (after Eno: seven incommensurable loops), Current (after Riley: op-art shader
    with uniforms), Test Pattern (after Ikeda).
  - **Enterprise:**
    - Line 1 Machine Monitor: MQTT live path with a simulation fallback, threshold alarm, and a webhook
      behind an "arm" gate.
    - Store Signage Rotator.
    - Customer Sentiment Wall: on-device model, which LATCH asks before loading.
  - All six built first try with zero validate problems. Fixes the agent made while tuning:
    smoothing, an empty-string coalesce, too much bend, a dark backdrop.
- **Open:**
  - Release PR: GitHub kept failing earlier, so `more-examples` has no PR yet.
  - `capture_output` end to end (needs a person to approve).
  - Electron.
  - Better WebGPU/vision models (look at github.com/hackbuild libraries; the user asked for this next).

## 2026-11-25 (later 144): 1.5.0: WebMCP agent tools + relay, 14 example flows

- **Examples** (commit d4fa667): `data/flow-snippets-gallery.ts` (14 flows), nine personas, interest chips in
  NodeExplorer, Frutiger Aero in `STARTER_FLOW_IDS`. The Image Captioning node's BLIP defaults now 401
  on Hugging Face and `vit-gpt2` fails to load in onnxruntime-web, so Narrated Camera uses the VLA node
  (SmolVLM). That default is still broken and needs a fix.
- **Agent tools** (`services/agentTools/`): `registry.ts` handles mode gate, schema
  (`schema.ts`), buckets, consent resolver (default deny), FIFO queue, timeout, result cap and audit.
  Tools are in `tools/read.ts`, `tools/edit.ts` and `tools/flows.ts`. `helpers.ts` covers effective
  ports incl. `_dynamic*`, strict `checkConnection`, secret masking, `summarizeValue` and
  `createNodeData` (stamps `_codeDisabled` on code types). `stores/agent.ts` holds the mode and relay
  flag (sessionStorage), grants, audit ring and per-flow checkpoints. `index.ts`
  `installAgentTools(env)` is called from EditorView (execution controls, view centre, frame);
  registration is serialised and re-registers when entering or leaving read-only.
- Adapters: `adapters/webmcp.ts` (native `document.modelContext` → `navigator.modelContext` → lazy
  `@w3c/webmcp-polyfill`; abort signal unregisters) and `adapters/relay.ts` (own embed: pinned
  `public/webmcp/widget.js` from `@mcp-b/webmcp-local-relay` 6.2.0, run from blob: scripts for the
  Electron CSP; ignores the widget's reload message).
- UI: `components/agent/AgentAccessMenu.vue` (header) and `AgentConsentModal.vue` (App).
  `utils/controlValue.ts` is shared with ControlRenderer. `estimateNodeSize` now counts texture
  previews.
- `latch_build_graph` suppresses Tidy's own history entry, so one call is one undo step.
  `latch_set_controls` re-stamps `_codeDisabled` (the `updateNodeData` re-enable trap).
- Verified with a real MCP client via the relay in Chrome (see the plan's status section). Open:
  `capture_output` end to end, Electron, Phase 4 polish.
- Test gotcha: after HMR the engine module can be duplicated, so reads return null. Reload before
  checking values.

## 2026-11-25 (later 143): 1.4.3: flow library, close ≠ delete, single-flow share/paste, Assets + EQ fixes

- `FlowState.open` (persisted; missing = open). `openFlows` getter drives tabs; `closeFlow` keeps the
  flow (switches tab, or creates Untitled when the last one closes); `setActiveFlow` reopens.
  `importFlows` returns `flowIds` and marks imported flows open.
- `composables/useFlowLibrary.ts`: shared open/close/rename/duplicate/delete/export/copy/import/paste
  actions (persisting as they go) + `looksLikeFlowText`. Used by `components/flows/FlowLibrary.vue`
  (new sidebar tab; sidebar tab state moved to `uiStore.sidebarTab` / `openSidebarTab`), FlowTabs
  (× = close; menu: Export Flow, Copy Flow JSON, Close Tab, Delete Flow…), the header (a labelled
  **Flows** button next to Examples toggles the library panel and replaced the Import/Export icons;
  Save = persist only; More → Flows) and the editor's `paste` listener (⌘V no longer
  preventDefault'd in keydown so the paste event can read clipboard text).
- Assets: chips wrap, drop zone stacks, grid `minmax(0,1fr)` so long names truncate.
- Equalizer: Tone.FFT 1024 + log-spaced bars (40 Hz–16 kHz), −90…−20 dB.
- Verified in Chrome: close/reopen, copy → ⌘V import, paste dialog prefill, open state survives reload.
- Nit: tab order after a reload follows database order, so a reopened flow can move to the end.
- Browser checks: use the Claude in Chrome extension, not Playwright-launched windows (maintainer asked).

## 2026-11-25 (later 142): 1.4.2: model-load prompt + loading pill, example placement, synth dials, singer melody modes

- **Runtime status** (`components/layout/RuntimeStatus.vue`, mounted in App): AI executors report unloaded
  models to `services/ai/modelNeeds.ts` (from `runModelInference` and Speech to Text); on Play a card
  offers to load them; a pill lists loading models (aiInference.listModelInfo) and nodes with
  `loading` outputs (AI-model nodes excluded, their `loading` also means inferring). Click → 
  `uiStore.requestFocusNode` → EditorView pans/selects. Verified in Chrome with Sing It Back.
- **Example placement:** `uiStore.beginSnippetPlacement` (ghost follows pointer, click places, Esc /
  right-click / outside cancels) and `requestOpenSnippet` (new tab, framed with `fitBounds` from stored
  positions: `only-render-visible-elements` leaves off-screen nodes unmeasured so fitView fails).
  Canvas min-zoom 0.1. Snippet cards restacked + line-clamped.
- **Synth/Bellows preset macros:** `engineParams.ts` MACRO_MAP (Tone/Attack/Release/Length/Vibrato per
  engine, relative to the preset's params; zero dials push nothing). Note FM `brightness` is velocity
  sensitivity (higher = darker), so Tone lowers it.
- **Singer:** `melodyMode` loop (default) / fixed / improvise; syllables counted with the singer's own
  dictionary + accent (`fitMelody` in singerManager). Measured: 14 words on 3 notes sing 1 s / 7 s / 6.7 s.
- **Speech to Text VAD:** adaptive noise floor in AudioBufferService + forced transcription after
  `bufferDuration` of continuous speech (the fake-mic tone held VAD "speaking" forever before).
- **Air Harp:** strum on quantized-note change (`changed` node) instead of a metronome; Tracking Overlay
  `strings` guide lines; Text Overlay instructions (+ new `subtitle` control).
- Not verified with real hands/faces/voice: Air Harp strum feel, Mouth Voice v2, Sing It Back with speech.

## 2026-11-24 (later 141): 1.4.1 shipped; Synth on bellows; Mouth Voice v2 + calibration; 3D game nodes

- **1.4.1 released** (PR #5, tag v1.4.1, Netlify live). Release workflow: Windows + Linux built, both mac
  jobs failed notarization again (Apple agreement missing/expired: same as 1.3.0/1.4.0). After the
  agreement is signed: `gh run rerun <Release run> --failed` for v1.3.0, v1.4.0 and v1.4.1.
- **Keyboard → Synth notes sustaining forever (in 1.4.1):** three causes. Synth released only `prevNote`
  (two keys held = first voice orphaned), its release `setTimeout` deleted whichever note was current
  when it fired, and `SynthNode.vue` ran a second WebAudio engine straight to `destination` (bypassing
  Audio Output). Synth now plays bellows via `configureVoice` / `setMonoGate`; `setMonoGate` follows note
  changes while held (legato, also helps Bellows Instrument). PianoKeyboard releases all on window blur /
  hidden and maps computer key → started note; KeyboardNode falls back to the still-held key.
  Verified in Chrome: 4 instruments, hold two keys, release → 0 RMS.
- **Mouth Voice v2 (branch `mouth-voice-v2-3d`, uncommitted):** `bellows-mouth-voice/mouthFeatures.ts`
  (features from blendshapes + inner-lip geometry + optional tongue pixels; auto rest-width baseline;
  calibration build/match/project). New node **Mouth Calibrate** (`mouth-calibrate`): guided rest/ah/ee/
  oo/oh/eh run, saves JSON into its `saved` control via `_controlUpdates`. Mouth Voice gains Landmarks,
  Calibration and Video inputs; p (puff→open), b (hum→open), w, sh. Flows: `mouth-voice` (basic, now with
  landmarks) and `mouth-voice-calibrated`. Chrome with scripted blendshapes: a timid face misread
  uncalibrated (ee silent, ah→uh), all six shapes right after calibrating. **Not tried on a real face.**
- **3D:** new nodes Key Input (`inputs`), Instances 3D, Point Stream 3D (with built-in player hit test,
  because Collide 3D → stream reset would be a graph cycle: the engine skips cyclic nodes), Collide 3D,
  Text Overlay (`visual`); Audio Analyzer gains `spectrum` (32 bands). Primitives now cast/receive
  shadows. Instances glow uses the instance colour via `onBeforeCompile` (fragment define is `USE_COLOR`,
  `vColor` is vec4 here → `vColor.rgb`). Flows: Build a 3D Scene, Sound City, Hold It in Your Hand
  (camera), Warp Tunnel, **Comet Dodge** (game; replaced endless-melody in the starters). All rendered
  and checked in Chrome; the game scores and resets on crash.
- **TODO (carried):** Bellows Instrument presets overhaul; the singing flow needs work (ask what feels off).

## 2026-11-24 (later 140): sidebar drag rewritten on pointer events; five showcase sample flows

- **Drag freeze (maintainer, real Chrome):** HTML5 drag from the sidebar left the grab cursor stuck and
  swallowed every click until reload. Not reproducible under Playwright (it emulates DnD). Replaced
  native DnD in `AppSidebar.vue` with pointer events: threshold 6px, teleported ghost label, global
  `latch-node-dragging` body class, drop target = `elementFromPoint` inside `.flow-canvas` or
  `.canvas-empty-state` (NOT `.empty-state`: the Properties panel has one too, which caused a false
  drop), Escape/blur/pointercancel/unmount cancel; `uiStore.requestNodeDrop(type, clientX, clientY)` →
  EditorView `addNodeAtClientPoint`. Touch skips it (tap-to-add). Verified in Chrome: drop on empty and
  busy canvas at the pointer, no add over Properties/sidebar, click-add intact, no leftover state.
- **Sample flows** (`flow-snippets.ts`, guarded by `starter-flows.test.ts`): air-harp, face-choir,
  sing-it-back, depth-mirror, rule-110-garden, chosen from a research pass on Max/TouchDesigner trends
  (MediaPipe interactives, magic-mirror depth, audience/voice). Starter picker now: lfo-kaleidoscope,
  bellows-progression, rule-110-garden, spinning-torus-3d, air-harp, face-choir. Chrome run: Garden
  plays (0.017 rms, quiet: maybe raise gains); Depth Mirror renders after the model download; the
  hand/face flows load cleanly (fake camera has no hand/face to drive them); Sing It Back needs the
  Speech Recognition + Sentiment models loaded in the AI Model Manager (its setup line says so).
  **Not yet played live by the maintainer.**
- **Then (same entry, maintainer asks):** new nodes `blob-track` (visual; motion = running-average
  background on an 80-wide luma grid, 4-connected blobs, greedy id tracking, styles/links/labels;
  outputs blobs/count/activity/x/y/onset) and `tracking-overlay` (visual; hand 21 / pose 33 / face 468+
  auto-detected, tech/neon/dots, fingertip web, note-name label), sharing `registry/visual/overlayCanvas.ts`
  (drawable-from-texture, surface, publish, dispose). MediaPipe Hand declares its existing `allHands`
  output. Air Harp v2 (harp + motion-pad chord per bar + granular `public/samples/glass-cloud.wav`, a
  synthesized 8 s D-dorian texture, scrubbed by hand x + tech HUD), Sing With Your Face v2 (choir-aah
  chord on mouth gate + neon face HUD), plus blob-cam, play-the-room, skeleton-hud and five beginner
  flows (first-sound, play-the-keyboard, type-to-speak, see-your-voice, endless-melody). 33 snippets.
  **Discoverability:** header Examples button + empty-state "Browse all N example flows" open the
  explorer on the Example Flows tab (renamed from Snippets) via `uiStore.openNodeExplorer('snippets')`,
  applied after NodeExplorerModal's reset-on-open.
- **Mouth Voice** (`bellows-mouth-voice`): blendshapes → (open, round, spread, closed, lipTeeth, tongue)
  → nearest vowel prototype (hand-set mouth chart, hysteresis 1.35×) or m / v / ð; held note via
  `vocalKeyDown`, live `vocalShape(nodeId, phoneme, params)` (new in singerManager: posts phoneme +
  jawSet/lipOpen/lipRound/tongueFront/tongueHigh/glide only on change; offsets are the DEVIATION from
  the chosen vowel's prototype, clamped ±0.45, because absolute offsets closed the lips on "oo" and
  silenced it). Verified in Chrome with scripted blendshapes: ah/ee/oo/hum all sound, centroid oo 845 Hz
  vs ah/ee ~1100 Hz; rest is silent. Prototypes are visual guesses: tune with real faces.
  Sample `mouth-voice` (Mouth to Voice). 34 snippets.
- **Header responsive:** secondary actions in `.header-secondary` hide ≤1440px behind a More menu
  (`.header-more`); view/AI labels hide ≤1200; brand text, flow name, Examples label ≤900; history ≤640;
  AI button moves into More ≤480. Media queries live at the END of the scoped style (base rules later in
  the file override them otherwise). No horizontal overflow at 390 / 768 / 1100 / 1500.
- **TODO (maintainer): the singing flow (Sing With Your Face / Voice Keys) "does need work"**; ask
  what feels wrong (timing of syllables vs mouth, pitch, lyric stepping).
- **TODO (maintainer, later): Bellows Instrument presets.** Wants a fuller preset/instrument list (check
  whether bellowsjs exposes a list-instruments/preset catalog), browsing by instrument category, a
  "define your own" path with settings, and vocal instruments in the same picker.

## 2026-11-24 (later 139): bellows heard only via Audio Output, sidebar drop fix, 1.4.0

Maintainer testing: a Singer played with no Audio Output and muting the output didn't silence it;
dragging a node from the sidebar onto the canvas failed.
- **Bellows follows the LATCH rule (only Audio Output reaches the speakers).** `routeChannel` routes an
  unwired channel to `SILENT_OUTPUT` (direct output 16, never connected); wired ports allocate 1..15;
  no free port = silent, not master. Send forced 0 on every bellows node and the **Reverb Send control
  removed** (the FDN bus returns into master, past the wire). Help text updated; Chords & Arpeggio and
  MIDI Keyboard starters now go bellows → Bellows Reverb → Audio Output (an audio input takes one
  wire, last edge wins, so the two starter voices get one Audio Output each). **Breaking:** 1.3.0 flows
  with bellows nodes are silent until wired (CHANGELOG says so). Possible follow-up: a load-time
  migration that adds an Audio Output to unwired bellows nodes (needs a graph-level hook; per-node
  `migrate()` only sees node data).
  - Chrome speaker tap: Singer unwired 0, wired+muted 0, wired 0.131; starter 0.154.
- **Sidebar drag-drop:** on an empty canvas the starter-template overlay (outside `<VueFlow>`) refused
  `dragover`, so drops never fired. `.empty-state` now forwards `dragover`/`drop` to the canvas handlers;
  `onDrop` measures from `.flow-canvas`, not `currentTarget`. Verified empty and non-empty canvas.
  No freeze reproduced under Playwright; ask the maintainer if it recurs with nodes present.
- bellowsjs published as **0.5.2** (not 0.6.0: bellows-voice/bellows-wasm peer on `<0.6.0`).
- Released as 1.4.0 (tag `v1.4.0`); desktop jobs still need the Apple agreement.

## 2026-11-24 (later 138): bellows as a LATCH node family (branch `bellows-nodes`)

Asked: bellows nodes should have an audio out; then "more bellows nodes … soundfonts … singer as an
instrument … bellows can do a ton". Built bellowsjs-side foundation + 13 LATCH nodes.
- **bellowsjs (repo `ossuary-projects/bellowsjs`, published as **bellowsjs 0.5.2** (main dd9e59c, tag v0.5.2)):**
  direct outputs/inputs (`boot({outputs,inputs})`, `inst.route(k)`, `b.outputNode/inputNode(k)`,
  `b.inputChannel(k)`; KernelEngine `process(l, r, io?)`, messages `channelOutput` +
  `createInputChannel`, off by default = byte-identical 0.5.1) and a `filter` effect (Svf modes,
  12/24 dB, ladder; log-domain cutoff glide; BP normalized). 1463 tests pass. Shipped as a patch, not 0.6.0:
  bellows-voice 0.8 and bellows-wasm 0.2 peer on `bellowsjs <0.6.0`, and every addition is opt in.
- **LATCH:** `package.json` needs `bellowsjs ^0.5.2`.
  - `ExecutionContext.connectedOutputs` (engine fills it from edges) so a source knows its port is wired.
  - bellowsManager: boots with 16 outputs/16 inputs; `routeChannel()` slot allocator (Tone.Gain per
    port + its own SAC keep-alive Signal: same passive-node trap as master); `acquireInputPort/
    feedInputPort`. Send forced 0 (the shared reverb returns into master); see later 139.
  - New: bellows-filter/reverb/delay/dynamics/modulation/saturator/eq/spectral (shared `bellows-fx/`
    factory + catalog-generated param table with drift test), bellows-soundfont, bellows-vocal-keys
    (singerManager `vocalKeyDown/Up/Bend`, syllables via `lyricsToSyllables` → phoneme indices,
    diphthongs split), bellows-beatbox, bellows-granular, bellows-tuning, chord-detect,
    cellular-rhythm, lsystem-melody. Filter added to the instrument's Insert Effect list.
  - **Verified in Chrome (speaker tap):** unwired starter 0.145 rms; kalimba→Filter→Audio Output 0.157,
    same with output muted **0.000** (fully off master); Tone osc→Bellows Reverb 0.355; SoundFont
    0.0175 (gain×2 → 0.0359; no font → 0); Voice Keys sings "hel|lo|world|how|are|you" looping with
    IPA/jaw outputs; Beatbox loops; Granular 0.063 (no file → 0).
  - Gates: typecheck 0 · lint 0 errors · vitest 203 files / 3033 · build:web OK.
- Open: MIDI-file player node, SFZ/sample-kit node, analysis nodes (key/LUFS), per-node custom
  `defEffect`; 15 wired outputs / 16 inputs per kernel (past that a node is silent).
- 1.3.0 release still blocked only on the Apple developer agreement (re-run failed jobs of run 45369471437).

## 2026-11-24 (later 137) — Maintainer test fixes + 1.3.0 release

Fixed from live testing of the packaged app, then committed, merged to `main` and tagged `v1.3.0`.
- **Release run #1 failed:** macOS notarization → Apple 403 "required agreement is missing or has expired"
  (maintainer must accept the agreement at developer.apple.com, then re-run failed jobs); Linux `.rpm`
  maker broke on the runner's rpm 4.20 (`cp: cannot stat 'usr/*'`) → MakerRpm removed (never published).
- **Bellows-only flows were silent** (Chords & Arpeggio; Generative Melody played because it uses a Tone
  synth). Tone's standardized-audio-context keeps a node *natively* disconnected from the destination until
  it sees an active SAC input; bellows feeds LATCH master from its native analyser (outside SAC), so master
  stayed unplugged. Fix: `masterKeepAlive = new Tone.Signal(0).connect(master)` per kernel in
  `bellowsManager.getBellows` (disposed in `disposeKernel`). Verified on a speaker tap: 120/120 frames with
  sound vs 0/120 without. Bellows errors now `console.warn` once instead of being swallowed.
- **Webcam unavailable in the packaged mac app** (no TCC prompt): unsigned/local builds kept Electron's
  ad-hoc identifier `com.github.Electron` and helper apps failed `codesign --verify`. `forge.config.ts`
  `postPackage` re-signs deep ad-hoc, then the outer bundle as `com.lumencanvas.latch` with the
  entitlements (skipped when `APPLE_TEAM_ID` is set — CI's Developer ID signing handles it).
- `customNodes:scanDirectory` creates the folder first (ENOENT console noise on fresh installs).
- **Singer/Speak pronunciation:** we never passed bellows-voice a pronouncing dictionary, so lyrics went
  through letter-to-sound rules only (~77% of words exact; unstressed vowels not reduced: "listen" →
  ˈlɪ.stɛn, "island" → ˈɪ.slænd, "beautiful" → ˈbju.ɾaɪ.fʌɫ). New shared `dictionary` toggle (default
  ON, with a note) lazy-imports `bellows-voice/dict` → `cmudict()` once (own 576 KB-gz chunk, ~70 ms
  build), sets `singer.dictionary`, and passes it to `toIPA` for the IPA output. A line triggered
  while the dictionary loads is held (not sung by the rules) and flushed on load/failure. Tests in
  bellows-voice.test.ts. Needs ears.

## 2026-11-24 (later 136) — Release prep for 1.3.0 (compat-first)

Goal: publishable, with existing users/flows unaffected. Nothing committed. Version → **1.3.0**, new
`CHANGELOG.md` (user-facing; release.yml still auto-generates notes from commits).
- **Desktop storage migration** (`src/main/storageMigration.ts`): ≤1.2.x stored everything in the `file://`
  origin; 1.3 serves `app://latch`. On first packaged launch a hidden file:// window dumps localStorage +
  every IndexedDB DB (schema + records; Blob/Date/binary tagged), a hidden `app://latch/__migrate.html`
  (served by protocol.ts) MERGES it in (add-only — never clobbers, safe to retry), flag file
  `<userData>/.storage-migrated-app-scheme`. Verified e2e (dev build via Playwright: flow shows in UI, Blob +
  Date + LS keys survive, idempotent) and on the **packaged .app** (fuses block Playwright → launched directly
  on a seeded profile; log "merged 4"; flow present in app_latch IDB). Found + fixed on the way: the
  `GrantFileProtocolExtraPrivileges=false` fuse made file:// storage "Access is denied" → fuse now **true**
  (commented in forge.config.ts); original "only if target empty" rule would have lost data after one
  failed attempt → merge semantics. Cache Storage (AI models) not migrated.
- **Compat check:** dumped all node definitions at HEAD vs now (temp worktree): 0 removed nodes/ports/controls,
  0 changed defaults; only +2 nodes, 2 port types widened to `any`, progression `cadence` boolean→toggle.
  Timing/gate/counter behaviour changes reviewed: all genuine bug fixes (listed in CHANGELOG).
- **Duplicate Flow** now remaps node/edge ids (shared ids shared executor state + Control Panel);
  `uiStore.cloneControlPanelForNodes` gives the copy its own panel (callback from FlowTabs — a direct
  flows→ui import blew up Pinia types).
- **Spring/slew/tween/integral/derivative** NaN-latch fixed (`finiteOr` in executors/signal.ts).
- **Issue #1:** `stubs/onnxruntime-node` + `stubs/sharp` via deps + `overrides` (~300 MB less; Termux not
  verified on-device). `onnxruntime-common@1.24.3` added as a direct dep (transformers.web imports it
  undeclared; it was only hoisted via onnxruntime-node). See stubs/README.md. Not yet replied on the issue.
- **Deps:** `npm audit fix` (prod 11 → 2 moderate, both dompurify via monaco — needs monaco major). Vue
  3.5.27 → 3.5.46 (old one had a high SSR advisory) caused TS2589 in Pinia stores → fixed at the root with
  type-level `Raw<Node>[]`/`Raw<Edge>[]` in FlowState/FlowSnapshot + `markRaw` history entries (immutable
  snapshots; restore deep-clones).
- **Typecheck now covers src/main** (`tsconfig.main.json`, chained in `npm run typecheck`) — it never did.
- Gates: typecheck 0 · lint 0 err/47 warn · vitest 199 files **2976** pass · build:web + electron OK ·
  Electron smoke (19-node starter, 39 fps, 0 console errors, MediaPipe under narrowed CSP) · web preview
  smoke 0 errors · `npm run package` OK · migration e2e dev + packaged.
- **Before tagging:** commit on a branch (not main), push, let CI run, then tag `v1.3.0`. Still needs ears
  (bellows/voice), eyes (GPU fixes), hardware (BLE/MIDI/serial), and an on-device Termux try.

## 2026-11-23 (later 135) — Adversarial review of the uncommitted changeset + fixes

4 read-only reviewers (security/Electron, audio, visual/IO/AI, core/layout/starters) → ~30 findings, all
verified and fixed except where noted. Nothing committed.
- **Security:** a flow file could hide `nodeType` in `controls` to slip a Function node past the trust prompt
  (fixed: reserved keys stripped in docToFlowState; trust-prompt import now fails closed to `disable`). Emulator
  `pathToData` became a `<script src>` from flow data (now allowlisted to cdn.emulatorjs.org / same origin).
  CSP narrowed from all of jsdelivr to `/npm/@mediapipe/` + the pinned onnxruntime-web path
  (tests/unit/main/csp-sync.test.ts keeps it in step with ai.worker.ts). Device chooser settles on unknown id.
- **CLASP:** connect resolving after Stop/delete resurrected an orphan socket (epoch + shared in-flight
  promise); a node switching connectionId kept the old link retrying forever; late Get replies guarded.
- **Saved-flow regressions reverted:** Array/String Slice negative End (back to: -1 = to end, others = JS
  slice), String Replace `_error` port restored, Equals parses a typed side only vs a wired non-string.
- **Other:** Quantize precision (decimal-places rounding), Delay wired value clamped to 10 s, sameValue fast
  path, delete no longer prunes Control Panel tiles (undo keeps position), Play button green → success-700.
  Audio: singer Done no longer fires on cancel; probe/alloc retry storms gated; audio-player pendingPlay
  cleared on error. Visual: render-target fast path (isRenderTargetTexture), WebGLTexture input cached per
  slot, AI triggers queued until model loads, BLE read guarded across swap, webcam snapshot pendingCapture.
- **Known/intentional, not changed:** Gate passes pulses when open (no hold); Counter Set applies on change;
  subflow executor doesn't collect `multiple` inputs (subflows dead anyway); duplicated flows share node ids
  → share Control Panel layout; raw bellows params unclamped.
- **Gates:** vue-tsc 0 · eslint 0 err/47 warn · vitest 199 files **2973 passed** · build:web + electron-vite OK.

## 2026-11-23 (later 134) — System-wide fix sweep: bellows 0.5 + voice nodes, Electron 43, starters, layout, trust prompt

7 parallel audit+fix agents (disjoint file ownership, one working tree) + my own glue fixes. Nothing committed.
- **bellows:** bellowsjs 0.5.0; channel leak (Instrument.dispose), stale preset params, Stop→Play boot race
  (generation counter), raw-param removal, rampParam, granular dropped, drift test vs listEngines() (caught 9
  presets with changed engines). NEW `bellows-singer` + `bellows-speak` (bellows-voice 0.8; articulator/mouth
  outputs for visuals). `optimizeDeps.exclude: ['bellows-voice']`; notices at public/THIRD_PARTY_NOTICES.md.
- **Electron:** pinned **43.8.12** (44+ needs macOS 13; this dev Mac is 12.7). Forge 8 / electron-vite 5, `app://`
  protocol (COOP/COEP, absolute paths), sandbox on, IPC sender checks, CSP, fuses, permission handlers, unused
  bridge removed, BLE/serial device chooser. Smoke: flow plays, 0 console errors. CI → Node 24, gh-pages jobs gone.
  Open: old file:// IndexedDB data doesn't migrate to app://.
- **Engine:** `multiple: true` inputs now collect every wire (scene-3d/group-3d only got the last one).
- **Starters:** 8 audited (keyboard-synth was silent, labels lost on insert), 12 new (20 total), drift test.
- **Layout:** Expose-to-Control-Panel never worked; layout was global (cross-flow deletes) → per-flow; touch +
  keyboard; BaseNode caps inline controls at 8; new "Tidy graph" (Shift+Alt+L). Open: layout not in flow file.
- **Nodes:** media/IO/core sweeps fixed the known lists + many new bugs (see agent reports in session).
- **Security:** import trust prompt (ImportTrustModal; code disabled by default); base.css focus ring fixed.
- Gates: typecheck 0 · lint 0 err · test:unit **2953** pass · build:web 0 · electron build + smoke 0 errors.
- Still open: subflow runtime (design in docs/agents/plans/SUBFLOW_RUNTIME_2026-11.md); signal.ts spring NaN-latch;
  bellows voice/sound needs ears; GPU fixes need eyes; BLE/MIDI/serial need hardware.

---

## 2026-11-23 (later 133) — Deep state-of-the-project audit (read-only)

Full report: **`docs/agents/AUDIT_2026-11-23.md`**. No source changed. Headlines:
- **Jul-23 work (68 files) still uncommitted after 4 months**; latch.design serves `main@976d720`, so none of
  those fixes are live. A fresh review found 6 issues to fix before committing (bellows channel leak / stale
  preset params / Stop→Play boot race; rising-edge lost across reconnect; send-on-change never re-arms;
  color-correction hue input rescaled).
- **Issue #1 (Termux EBADPLATFORM)** root cause: transformers' hard dep `onnxruntime-node` (os-restricted).
  Fix = local stub packages + `overrides`; reporter has pinged 4x since Aug.
- **Security:** no import trust prompt exists (code.ts comment claims one); Electron preload exposes unused
  `openPath`/`setBasePath`/`on` → shared flow can write + launch files on desktop; Electron 29 EOL;
  MediaPipe WASM loaded from `@latest` (prod runs 0.10 JS vs 1.2.3 WASM).
- **New bugs:** base.css `button:focus{outline:none}` kills keyboard focus rings app-wide; material-3d
  per-frame material churn; envelope level-triggered. 42/45 deferred items still open (subflows still dead).
- **Deps:** bellowsjs 0.5.0 non-breaking + fixes LATCH's channel leak; transformers 4.3.2; three r187; whole
  toolchain majors behind; CI on Node 20 + removed action runtimes; last tag v1.2.0 vs pkg 1.2.14.

---

Entries before November 2026 (June–July: modernization, Phase 6, bellows, audits) are in
`docs/agents/archive/HANDOFF_2026-06_to_2026-07.md`.
