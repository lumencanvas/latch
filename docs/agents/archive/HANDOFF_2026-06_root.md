# LATCH Development Handoff

## Project Overview

LATCH (Live Art Tool for Creative Humans) is a node-based creative flow programming environment built on Vue 3 + Electron with 133+ nodes across 18 categories. It serves creative coders, VJs, installation artists, hardware hackers, and IoT makers.

## Tech Stack

- **Frontend**: Vue 3 + TypeScript + Vite
- **Desktop**: Electron
- **Audio**: Tone.js
- **3D/Shaders**: Three.js
- **AI/ML**: ONNX Runtime, MediaPipe Tasks Vision, Transformers.js
- **State**: Pinia stores
- **Testing**: Vitest (823 tests, 812 passing, 11 todo)

## Current Status

**Version**: 1.1.0 (2026-06-16 — Gamepad, Visual Gamepad, and Emulator nodes)
**Build**: Passing (`npm run build:web`, 24s)
**Tests**: 1301 passed | 11 todo (1312 total)
**Branch**: `modernization` fast-forwarded into `main` for the v1.0.0 release.
Durable project rules now live in `CLAUDE.md`; this file is the change log.

**v1.0.1 release (2026-06-16).** Patch over v1.0.0. The v1.0.0 desktop apps were
unsigned/un-notarized (the release workflow never imported the Developer ID cert —
notarization failed with `TeamIdentifier=not set`, or was skipped entirely when
`APPLE_PASSWORD` was an empty/misnamed secret) and the UI showed a hardcoded
`v0.1.0`. Fixes: corrected the `Prod` Apple secrets (`APPLE_PASSWORD`/`APPLE_ID`),
added a macOS keychain cert-import step to `release.yml`, and sourced the
displayed version from `package.json` (`src/renderer/version.ts`). Tagged
`v1.0.1` → release workflow building (signed/notarized desktop + web); Netlify
auto-deploys `main`.

**v1.1.0 release (2026-06-16).** Ships the Gamepad, Visual Gamepad, and Emulator
nodes (see entries below). Tagged `v1.1.0` → release workflow (signed/notarized
desktop + GitHub Release + web to Pages); Netlify auto-deploys `main`. The
EmulatorJS *runtime* (boot/canvas/audio/in-game input) is browser-only and was not
exercisable headless — shipped on the maintainer's explicit go-ahead after the
surrounding code, mappings, UI, heal, and resize were verified green.

**Controller + emulation nodes (2026-06-16).** Shipped three interoperating nodes
around a shared unified `ControllerState` (`services/input/controllerState.ts`):
(1) **Gamepad** (`inputs`) — Web Gamepad API → ControllerState, per-frame polling;
(2) **Visual Gamepad** (`inputs`) — interactive SVG controller on the node body and
in the Control Panel, visualizes an input state and outputs touches
(`components/controls/GamepadDisplay.vue`); (3) **Emulator** (`video`) — EmulatorJS
libretro cores, ROM uploaded to IndexedDB via the asset store, resizable, canvas →
`texture` + audio → `audio` outputs, and N controller inlets (= core's maxPlayers)
that accept a ControllerState (Gamepad node or a CLASP receive). Mapping +
EmulatorJS integration in `services/emulation/{coreMap,emulatorjs}.ts`, executors in
`engine/executors/{gamepad,emulation}.ts` (gc/dispose wired). Referenced
doot-games' retro-arcade for the `gameManager.simulateInput` + per-core index
tables and the WebGL/AudioNode capture patches. Plan:
`~/.claude/plans/soft-spinning-umbrella.md`. Browser-only paths (EmulatorJS boot,
texture/audio capture, in-game controller injection) need manual verification with a
real ROM; everything else is typecheck/lint/test-green and UI-verified.
EmulatorJS is single-instance (one Emulator node at a time); cores load from the
EmulatorJS CDN (path-configurable).

**Emulator/controller follow-up fixes (2026-06-16).** Audit + fixes after testing:
(a) the custom-component nodes (`emulator`, `gamepad-visual`) could persist with
Vue Flow `type:'custom'` and render as a generic BaseNode — fixed by deriving the
custom-component set from the registry (`CUSTOM_NODE_TYPE_IDS`) and healing node
types on flow activation (`flows.ts` `healNodeTypes`). (b) **Start/Stop/Reset
inlets** now boot/teardown/reset the emulator (they only `resume()`d a running game
before): the component registers boot/stop/reset callbacks on mount via
`registerEmulatorNode`, and the executor drives them on trigger rising edges; removed
the now-unused `loader.pause()/resume()` cruft. (c) **Resize** verified working
(280×240→370×310 via a real drag); added `nodrag` + `preventDefault` so the game
screen/buttons don't drag the node. Note: the Vue Flow minimap (bottom-right panel)
can cover a node's resize handle when the node sits in that corner — pan the node
out to resize. (d) **ROM uploads**: added a `rom` asset type + broadened the asset
browser `accept` to ROM/disc extensions + a ROMs filter tab (ROMs were `image`-typed
and the upload `accept` blocked them). (e) Controller mapping re-audited and sound
(faithful to doot's per-core `padAlias`→`touchIndex`, Y-axis negated for the Web
Gamepad convention, analog-axis indices get full-scale); +5 cross-core tests.
**Still unverified headless** (needs a real ROM in a browser): the actual EmulatorJS
boot, canvas→texture, audio bridge, and in-game controller injection — the engine
runs the executor for all nodes (topo sort, no pruning) so the trigger→boot wiring
is sound, but it can't be exercised in the headless test harness.

**v1.0.0 release (2026-06-16).** First stable. `main` fast-forwarded to the
modernization work (68 commits: transformers.js 4 / three r184 / clasp v4
upgrades, in-browser WebLLM + VLA + RAG nodes, dirty-flag engine + golden harness,
connection-manager + CLASP UI redesign, mobile/touch tier, and the resource-leak
fixes from `docs/agents/archive/AUDIT_2026-06-16.md`). Tagged `v1.0.0` → triggers
`.github/workflows/release.yml` (signed mac/win/linux builds + GitHub Release + web
to GitHub Pages); Netlify auto-deploys `main`.

**Release sweep (2026-06-16).** Pre-deploy verification all green: `typecheck`
clean, `eslint src/renderer` clean, unit suite 1301 passing, `build:web` succeeds.
Release/deploy is tag-triggered: pushing a `v*` tag runs `.github/workflows/release.yml`
→ builds signed Electron apps (mac arm64/x64, win, linux), creates a public
GitHub Release with artifacts, and deploys web to GitHub Pages; Netlify
auto-deploys web from its production branch. Known non-blockers carried into the
release: security findings (intentionally deferred by the maintainer — the code
node is not sandboxed; flows import unvalidated) and the per-frame async storms
documented in `docs/agents/archive/AUDIT_2026-06-16.md`.

**Deep full audit (2026-06-16).** Three parallel read-only passes over the whole
app + all 63 branch commits — design-system/theme, resource-leak/lifecycle, and
session-work correctness — written up in `docs/agents/archive/AUDIT_2026-06-16.md`. Ground truth:
1298 tests pass, typecheck + eslint clean. **Fixed this pass (resource leaks, the
class CLAUDE.md flags):** (1) mqtt/websocket/http executors leaked live
`WebSocket`s — their `gc*State`/`disposeAll*` existed in `executors/index.ts` but
were never wired into `ExecutionEngine` (the standalone executors override the
legacy connectivity ones, so `gcConnectivityState` never covered them); wired into
both the per-node GC path and `stop()`. (2) Added missing `gcUtilityState` /
`gcMessagingState` per-node GC (only `disposeAll*` existed). (3) VLA/SmolVLM model
leaked GPU/WASM on unload — the `{processor,model,vlm:true}` wrapper has no
`dispose()` so `model.dispose()` never ran; added `disposePipe()` used on
unload/dispose/clear-cache. (4) `AudioManager.resume()` now calls
`notifyListeners()` so the "Enable Audio" UI doesn't go stale. **Top outstanding
(see audit doc):** BleAdapter notification listener never removed (HIGH),
`--radius-xs` + numbered error/success/warning color tokens undefined across the
app (decide intent / add scales), subflow/TextureBridge cleanup gaps, AIInference
worker `onerror` doesn't reject pending requests. A follow-up adversarial
verification pass (also 2026-06-16) **overturned** the first pass's
"ThreeShaderRenderer materials leak (HIGH)" as a false positive — the materials
are disposed by `visual.ts`; only vestigial dead code remains. Added +3 GC
regression tests (suite now 1301). **Pass 2** added security + async-robustness
audits (in the audit doc): headline findings are that the Function/Expression
"sandbox" is `new Function` + `with(ctx)` with full global reach (not sandboxed),
flow import does zero validation (shared flows can carry code + auto-connect
targets), and several per-frame async storms (imageLoader asset-fail, webcam
getUserMedia, http-request flood, connect storms). UI fixes this session: moved
the new-tab `+` to sit right after the flow tabs (`FlowTabs.vue`, `flex:0 1 auto`)
and made the VLA node show its loading spinner while the model downloads (it only
showed during inference before — `ai.ts` reports `loading` when
`getModelInfo(...).state==='loading'`).

**Connection-manager / CLASP UX review (2026-06-15).** The modal is a clean
master–detail (280px list + editor), but the **editor pane is the "busy" part**:
for CLASP it stacks, flat with equal weight, badge → Name → `ClaspInfo` (a protocol
paragraph + doc link + MIDI/OSC/Serial→Bridge callout) → `ClaspDiscovery` (Public
Relay row + Local-Servers/Scan) → `ProtocolFormFields` (URL/host) → actions. Measured:
**1311px tall in a 740px pane (1.8× overflow), 12 controls, 6 sections**, and the
primary action (Create/Save) is buried at the very bottom. Root causes: (1) education
dominates config (ClaspInfo shown inline every create/edit), (2) three competing
"set the server" paths shown at once (relay / scan / manual), (3) no hierarchy
(same-weight boxed sections), (4) buried primary action, (5) hardcoded purple
gradient + ad-hoc tinted boxes (token drift). **Recommended fixes (ranked):**
collapse `ClaspInfo` into a disclosure/popover; one clear primary path + Advanced;
**sticky action footer**; group with real section hierarchy; don't re-educate on
edit; token cleanup. Subsystem: 16 components, ~4900 lines (incl. a 947-line
HttpTemplateEditor).
  - **DONE 2026-06-15:** (1) **Fixed the surprise permission** — `ClaspDiscovery`
    auto-scanned localhost via WebSocket on mount + every 10s, firing Chrome's
    local-network-access prompt with no explanation. Made local discovery
    on-demand (Scan button only; kept the external relay status check), removed
    the 10s interval + dead 508-IP code, and added a pre-scan explanation. Verified
    0 localhost WebSockets on open (only after Scan). (2) **Decluttered the editor**
    — `ClaspInfo` → collapsed `<details>` disclosure; sticky Cancel/Create/Test
    footer; re-tokened the off-brand indigo/purple header → teal `--color-primary-*`.
    Editor height 1311 → 1054px. Browser-validated. (3) **Primary-path + Advanced**
    — for CLASP, discovery (Quick Connect relay / Scan local) now leads and the raw
    Server URL / Auth Token fields are tucked under a collapsed "Advanced"
    disclosure (its summary shows the chosen URL); selecting a server highlights it
    (✓) and updates that summary. Non-CLASP protocols keep fields inline. The whole
    CLASP create flow now fits without scrolling: editor height **1311 → 649px**.
    (4) **Auto-connect toggle** — audit found `ConnectionManager` auto-`connect()`s
    any `autoConnect` connection (incl. on app load), and `autoConnect` defaulted to
    true and was **never exposed in the editor** → every connection silently
    auto-connected on create + every load, prompting for localhost access with no
    off switch. Added visible auto-connect / auto-reconnect toggles; new connections
    now default `autoConnect=false` (editor overrides protocol defaultConfig + modal
    backstop), so creating one makes 0 network connections until the user opts in.
    Browser-verified (toggle off by default, 0 localhost WS on create). Existing
    connections keep their saved value.
  - **Forward audit of the rest of the subsystem (2026-06-16):** (5) **HttpTemplate
    Editor.handleTest** swapped the test template into the live `connection.templates`
    and only restored it / disposed the temp adapter on success — a failed test (the
    common case) clobbered the connection's saved templates + leaked the adapter.
    Moved restore + dispose into `finally`. (6) **TemplateSelect** leaked a `document`
    click listener if unmounted while its dropdown was open — added `onUnmounted`
    cleanup. Everything else (ConnectionStatusBadge, ProtocolSelector/FormFields,
    ConnectionSelect, NodeConnectionStatus, ConnectionList) is clean — no auto-network,
    no polling, no leaks.
  - **Dead code (surfaced, NOT removed):** `ConnectionSidebar.vue` (327 lines) is
    imported by 0 files (the modal uses `ConnectionList` directly). Likely a
    superseded alternative UI — flag for the maintainer to remove or wire up.
  - **Still optional:** real section grouping for the other protocols; the broader
    subsystem (ProtocolSelector, TemplateSelect, the 947-line HttpTemplateEditor) is
    untouched and lower-priority.

### Remaining work snapshot (2026-06-15)
Source of truth: `docs/agents/plans/MODERNIZATION_PLAN_2026.md` (checkboxes). In short:
- **Phase 1:** wire `prefersReducedMotion()` into animated nodes.
- **Phase 2:** flip dirty/deferred from opt-in → default (needs in-app validation);
  optional trigger-edges.
- **Phase 4:** Vector Memory corpus persistence across reload; optional LLMLingua-2
  compress node; promote a modern ungated text-gen default. (license now in the UI ✓;
  WebLLM catalog expanded to ~25 models ✓)
- **Phase 5:** ✅ responsive overlay panels + reopen rails + mobile default-closed;
  ConnectionMode.Loose + bigger handles; **tap/click-to-add nodes** (cascade so
  they don't stack); **Enable Audio button** (iOS/suspended recovery). STILL
  REMAINING: verify/enable explicit tap-to-connect (connect-on-click); `p5-layout`
  polish (radial menu, 44px targets across all controls); `p5-osc-bridge-first`
  (headless config). Real-device touch feel still wants your testing.
- **Phase 6 (flagship):** `p6-renderer` production wiring = the texture-bridge
  blocker (WebGPU `GPUTexture` → compositor's `WebGLTexture`); `p6-tsl-node`
  GLSL-parity + real shader-node wiring; `p6-postfx`.
- **Latent bugs:** ~~`smooth` node no-op~~, ~~WebLLM concurrent-engine leak~~,
  ~~timing/debug/input/clasp per-node state leaks~~ all FIXED 2026-06-15. Remaining
  minor: WebLLM `disposeAll`-during-load can orphan an engine.
- **UI/UX backlog (from the 2026-06-15 audit):** remaining sub-44px targets; modal
  a11y (no dialog role/focus-trap); token drift (no `--color-ai-*`). (Model license
  ✓, capability-badge a11y ✓, panel reopen ✓, palette tap-to-add ✓, Enable-Audio ✓.)
- **Validation gaps (non-headless):** WebGPU streaming end-to-end, clasp realtime
  (2 peers), per-shader visual regression, real-device touch, dirty/deferred in-app.
- **Meta:** all on `modernization`, not pushed/merged; ~52 npm advisories (don't
  `audit fix --force`).

---

## Session (2026-06-15) — commit backlog + Phase 5 capability badge + Phase 6 renderer scaffold

- **Committed the prior working-tree batch** (Phase 4 ML + Phase 5 capability/audio
  + clasp v4/three r184) in 7 task-aligned commits on `modernization` (deps+guards,
  three casts, WebLLM+Vector-Memory nodes, AI service catalog/storage/transfer,
  capability matrix, audio unlock, docs). HEAD was previously stuck at the Retrieve
  node while ~42 files of green work sat uncommitted.
- **`mod/p5-capability-badge`** (done) — built the per-platform requirement model
  the AUDIT flagged as a prerequisite (capability-duality), then wired the badge
  into `BaseNode.vue`. New `NodeRequirement` + `resolveNodeRequirement()` in
  `utils/platform.ts` (any-of `satisfiedBy` → no false "unavailable" on Electron);
  optional `requires?` on `NodeDefinition`; 9 gated nodes tagged. +17 tests
  (duality matrix + registry tagging). Browser-validated both directions with
  Playwright (badge shows when capability stripped; absent when present). Suite
  1262 green; typecheck + lint + build:web clean. Details in the plan doc.
- **`mod/p6-renderer`** (scaffold, flag-gated, default OFF) — first Phase 6 slice.
  New `services/visual/rendererBackend.ts`: `selectRendererBackend()` (picks WebGPU
  only when opted-in AND a real adapter exists, else WebGL; never throws) +
  `createWebGPURenderer()` (dynamic-imports `three/webgpu`, awaits `init()`). 8
  unit tests. **Browser-validated** the actual WebGPU device path (Playwright →
  Vite dev module import): real `WebGPURenderer`/`WebGPUBackend` rendered a red
  fixture, center pixel `[255,0,0,255]`. **Blocker for the next slice:**
  `ThreeRenderer.render()` hands downstream nodes a raw `WebGLTexture`
  (`__webglTexture`); `WebGPURenderer` makes a `GPUTexture`, so wiring it into the
  production texture bridge is a separate effort (documented in the plan). The flag
  is NOT yet wired into `ThreeRenderer` — production rendering is untouched. Suite
  1270 green; typecheck + lint + build:web clean.
- **Audit + fixes** — adversarial re-review of the two commits above. Found one
  real gap: `audio-input` self-captures the mic (getUserMedia) like `webcam` but
  was left untagged → tagged it `requires: ['camera']` (commit). Confirmed the
  rest correct: serial/MIDI/BLE use Web APIs (work on Electron via Chromium, so
  the duality resolves available there); MediaPipe vision/audio + speech-recog
  take inputs (no self-capture) → correctly untagged; no DMX/UDP nodes exist.
- **`mod/p6-tsl-node`** (prototype) — proved the TSL authoring path (Phase 6's
  core bet: shader graph, no GLSL strings). `services/visual/tslShader.ts`
  `createUVGradientMaterial()` (`colorNode = vec4(uv(), 0, 1)`). 1 headless test
  (graph builds without a GPU) + browser-validated WGSL compile/render: correct
  UV gradient on WebGPU (red L→R, green B→T, blue 0). Same texture-bridge blocker
  for production wiring. Suite 1273 green; typecheck + lint + build:web clean.
- **Deep audit (2026-06-15)** — adversarial re-read of the Phase 4 ML batch I
  committed but didn't author, against the repo's known bug classes. Found + fixed
  a **WebLLM concurrent-engine-creation leak**: `genToken` guarded the stream but
  not engine creation, so two triggers during a model load both ran the factory
  and leaked the overwritten (multi-GB) engine/worker. Serialized loads via an
  `engineLoad` promise + regression test (red→green). Independently verified safe:
  Vector Memory cleanup, transferable-image detachment (caller ImageData is
  deep-copied), WebLLM token supersession. Full writeup in docs/agents/archive/AUDIT_2026-06-14.md
  (2026-06-15 follow-up section). Suite 1274 green; typecheck + lint + build clean.
- **Fixed `smooth` node no-op** (documented latent bug) — it read `_prev` from
  controls and wrote it as an output, which the engine never feeds back, so it
  passed input through unchanged. Now holds previous value in a per-node
  `smoothState` Map (cleared on stop via `disposeAllInputState`, like
  `triggerPrevPressed`), emitting only `result`. 5 TDD tests (ease/converge/
  isolation/reset); golden flow #5 renamed + snapshot regenerated; dirty mode
  stays byte-identical (smooth isn't pure). Suite 1279 green; typecheck + lint +
  build clean.
- **High-level audit (2026-06-15) — architecture + UI/UX** (two parallel surveys).
  Verdict: architecture fundamentally sound (new Phase 4/5/6 code is reference-
  quality). Found + fixed a real leak: timing/debug/input/clasp per-node state had
  a `disposeAll*` (stop) path but no `gc*`, so deleting timer/scope/EQ/smooth/clasp
  nodes mid-session leaked their state (incl. heavy audio analysers + clasp media)
  until stop(); the dead per-node `disposeXNode` helpers are now reused by new
  `gcTimingState/gcDebugState/gcInputState/gcClaspState` wired into `updateGraph`
  (+ fixed `gateLastValue` never clearing). 4 TDD tests. **UX wins:** surfaced
  model `license` in the manager (gated-license flag; browser-validated 8 badges)
  and improved capability-badge a11y (`role="status"`, decorative icon, 11px).
  Backlog captured in docs/agents/archive/AUDIT_2026-06-14.md (top items: Enable-Audio UI button,
  touch-tier palette/targets, modal a11y). Suite 1283 green; typecheck + lint +
  build clean.
- **Mobile/touch tier + model catalog (2026-06-15, user-driven).** (1) **Expanded
  the WebLLM catalog** from 6 → ~25 verified ids pulled from the installed
  `@mlc-ai/web-llm` `prebuiltAppConfig` (tiny→8B, coder + DeepSeek-R1 reasoning +
  Qwen3/Phi-4); default stays Llama-3.2-1B. (2) **Responsive panel system** fixing
  the reported "panels eat space / no way to reopen when collapsed": a 768px
  matchMedia breakpoint sets `uiStore.isMobile`; on mobile both panels start closed
  and open as **overlay drawers** (absolute, never shrink the canvas) with a
  tap-to-dismiss backdrop; **persistent edge rails** reopen a collapsed panel on
  any screen size. (3) Canvas touch: `ConnectionMode.Loose` + larger handle
  hit-targets on coarse pointers. All mobile behavior gated on `isMobile`/
  `pointer:coarse` → desktop unchanged. Browser-validated at a 390px touch viewport
  (canvas stays full width with an overlay open; rails open, backdrop closes).
  **Known next gap:** the node palette is still drag-only, so you can open it on
  touch but can't place a node — tap-to-add is the top remaining mobile item. Suite
  1288 green; typecheck + lint + build clean.
- **Unified the streaming chat LLM UX (2026-06-15).** The WebLLM card behaved unlike
  the transformers cards (no Load button; loaded on-demand from the node; one engine
  at a time). Refactored `WebLLMService` to **multiple user-managed loaded engines**
  (`engines`/`engineLoads`/`loadStates` keyed by model id + `subscribe`/`preload`/
  `unload`/`isLoaded`/`loadedModels`/`getLoadState`); generation loads on demand and
  reuses; one active stream at a time; engines now PERSIST across flow start/stop
  (`stopActive()` settles the gen but keeps engines — like the transformers models).
  The manager's 'Chat LLM (Streaming)' card is now a normal card: select + Load/
  Unload + status + progress + a chip per loaded model. Tests rewritten for
  multi-engine. Suite 1292 green; typecheck + lint + build clean.
- **Audit fix: WebLLM `unload` race.** `unload` deleted the engine from the map
  before `interruptActiveGeneration` looked it up there, so unloading a model
  mid-generation never interrupted it (the stream then raced engine disposal).
  Now interrupts + bumps `genToken` via the local handle before deleting. TDD
  regression test added.
- **VLA node — built + browser-validated.** A true robotics VLA (SmolVLA's
  flow-matching action head) isn't transformers.js-runnable, so the node uses
  **VLM-as-policy** with SmolVLM: image + instruction → action/answer text, fully
  in-browser. `ai.worker.ts` gained a SmolVLM load path (`AutoProcessor` +
  `AutoModelForVision2Seq`, cached `{processor, model}`) + a `visionAction` infer
  method (`RawImage` → `apply_chat_template` → `processor(text,[image])` →
  `model.generate({...,return_dict_in_generate:true})` → slice prompt tokens →
  `batch_decode`). `AIInference`: a 'Vision-Language (VLA)' catalog entry (SmolVLM
  256M default / 500M alt, apache-2.0) + `visionAction()`. New `vla` node (image +
  instruction + trigger → action + loading + done) + async fire-and-latch executor.
  **Browser-validated end to end**: SmolVLM-256M loaded + answered "Red." for a red
  square (~60 s first run incl. download), zero console errors. 4 unit tests. Suite
  1297 green. (It's a normal `AI_MODELS` entry, so the model manager already
  renders it as a loadable 'Vision-Language (VLA)' card automatically.) Optional
  follow-ups: structured/JSON action parsing + a discrete-action helper; pair with
  a Webcam Snapshot for live VLA on video.
- **Audit + tap-to-add nodes (2026-06-15).** Audited the VLA node: gc is handled
  (no leak); documented one pre-existing, cross-cutting issue — `isNodeDisposed`
  (ai.ts) is exported but never called, so async AI-node completions can resurrect
  a removed node's cache (minor; cleaned on next GC/stop). NOT cleanly fixable —
  `disposedNodes` conflates removed-vs-stopped and isn't cleared on restart, so a
  naive guard would break a stop→start cycle (details in AUDIT). Then closed the
  **#1 mobile gap**: the node palette was drag-only (no touch), so **tap/click a
  palette item now adds the node at the canvas center** (palette requests via the
  ui store `pendingNodeAdd`+nonce; the editor projects + places; mobile closes the
  overlay palette after). Browser-validated at 390px (19→20 nodes, palette closes).
  Suite 1298 green.
- **Audit fix + Enable Audio (2026-06-15).** Audit of tap-to-add found adds stacked
  on the exact center (worst on mobile) and that the single-value request coalesced
  same-tick calls → **cascade** the positions + **queue** the requests (3 synchronous
  requests now place 3 distinct nodes). Then built the **Enable Audio button**: the
  `AudioManager.needsUserGesture`/`unlock()` backend had no UI, so iOS/suspended
  audio went silent with no recovery — added a warning-styled status-bar button
  (reactive via `subscribe`, shown only when a gesture is needed, calls `unlock()`).
  Browser-validated the binding (hidden by default, appears when needed). Suite
  1298 green; typecheck + lint + build clean.

## Recent Session (2026-06-14) - Modernization (Phases 0-4, branch `modernization`)

> **Resuming?** Paste the prompt in `docs/agents/handoff/NEXT_SESSION_KICKOFF.md` into a
> fresh session. Source of truth for the work list is
> `docs/agents/plans/MODERNIZATION_PLAN_2026.md`.

Large modernization effort on the `modernization` branch (NOT merged/pushed). Plan
+ live tracking: `docs/agents/plans/MODERNIZATION_PLAN_2026.md`; sourced findings:
`docs/agents/archive/MODERNIZATION_ASSESSMENT_2026-06.md`; deep audits: `docs/agents/archive/AUDIT_2026-06-14.md`.
All work is test-driven; suite went **1096 → 1245 passing / 11 todo**, with
typecheck + lint + `build:web` clean throughout. **All new engine modes are
OPT-IN and default OFF**, so production behavior is unchanged until explicitly
enabled. Project rule added: no AI attribution in git history (see `CLAUDE.md`).

### Phase 0 - Foundation
- `ExecutionEngine`: per-frame node resolution O(n^2) -> O(1) (`nodeById` Map).
- Cross-origin isolation: COOP/COEP (`credentialless`) in `netlify.toml` + Vite
  dev/preview, plus vendored `public/coi-serviceworker.min.js` (host-agnostic, so
  it survives the Netlify -> DigitalOcean App Platform move). Dev-only
  `crossOriginIsolated` log in `main.ts`. Added `vite-env.d.ts` (vite/client types
  were missing). CI already existed (`.github/workflows/ci.yml`) - verified, not
  duplicated.

### Phase 1 - Render-loop lifecycle (`ExecutionEngine`)
- Pause on `visibilitychange` (hidden) and resume with reset timing (no delta
  spike); optional FPS cap (`setTargetFps`, default uncapped); `MAX_FRAME_DELTA`
  clamp; `prefersReducedMotion()` + `clampDevicePixelRatio()` utils (renderers
  already pin pixelRatio to 1).
- Audit caught + fixed a concurrency race: the loop re-armed after `await` and
  could spawn a 2nd concurrent loop on hide->show; fixed with a `loopToken`.

### Phase 2 - Execution engine evolution (all OPT-IN)
- Golden oracle: `tests/unit/engine/golden/` deterministic harness + snapshots.
- Dirty (change-driven) mode: `setExecutionMode('dirty')` - pure nodes skip when
  inputs+controls unchanged; verified byte-identical to full mode + idle test.
  Pure allowlist (`PURE_NODE_TYPES`, 24 types) built by READING executors (grep
  is insufficient - e.g. `gate` hides module state).
- Deferred (fire-and-latch) async: `setDeferredNodeTypes()` - long-I/O nodes
  (HTTP, heavy AI) don't block the frame. A blanket change would harm per-frame
  MediaPipe/webcam (they await each frame), so this is opt-in, default empty.
- Latent pre-existing bug documented: the `smooth` node's `_prev` state never
  persists -> it currently passes its input through unchanged.

### Phase 3 - Dependency upgrades (staged)
- 3a Vue Flow: `node_modules` was already 1.48.2 (carets resolved to latest);
  aligned `package.json` + enabled `:only-render-visible-elements`.
- 3d transformers.js 3.8.1 -> 4.2.0: verified `env`/`pipeline` API against the
  installed type defs (zero code changes needed); typecheck + build + suite green.
  Worker uses `(pipeline as any)`, so v4 runtime semantics need a 1x browser
  check. Pulls native `sharp` + nightly `onnxruntime-web`; 52 npm advisories
  (do NOT `npm audit fix --force`).
- 3b three -> r184 and 3c clasp 3 -> 4 NOT done (need runtime validation).

### Phase 4 - ML modernization (started)
- `services/ai/VectorStore.ts`: dependency-free in-memory cosine vector store
  (RAG retrieval core); chosen over Orama/PGlite for zero deps + testability;
  12 tests.
- `Retrieve` node (`registry/ai/retrieve.ts` + `retrieveExecutor` in
  `engine/executors/index.ts`): Corpus `[{vector,text}]` + Query embedding ->
  top-K `matches` + newline-joined `context` (prompt injection) + `bestText`;
  pure, robust to malformed inputs; 6 tests. Embed already exists as the
  `feature-extraction` "Text Embed" node, so Embed -> Retrieve is usable now.
- `Vector Memory` node (`registry/ai/vector-memory.ts` + `vectorMemoryExecutor`):
  stateful, incrementally-built corpus. Inputs `vector`/`text` + rising-edge
  `add`/`clear` triggers -> outputs `corpus` ([{id,vector,text}], feeds Retrieve)
  + `count`. Per-node `VectorStore` in a module Map; `maxSize` ring-buffer cap
  (0 = unlimited); held triggers add once; malformed embeddings ignored (no
  throw); stable corpus reference between frames. Cleanup wired:
  `disposeVectorMemoryNode`/`gcRAGState` (node removal) + `disposeAllRAGState`
  (stop). 16 tests incl. Vector Memory -> Retrieve interop + same-frame add/clear
  ordering. Post-impl audit verified (by reading code): stable corpus ref is
  correct under dirty mode, real embeddings are plain number[] (worker
  Array.from), all port wirings type-compatible. Suite 1165 -> 1181.
- Model-catalog refresh (`AI_MODELS` in `AIInference.ts`): repo ids + sizes
  network-verified against live HF pages (2026-06-14). Added modern text-gen
  decoders (Qwen2.5/Qwen3, SmolLM2, Llama-3.2-1B/3B, gemma-3, Phi-4-mini, a
  verified abliterated Qwen3) + embedders (nomic, gte); moved whisper alts to
  onnx-community; removed unresolvable `Xenova/mobilenet_v3_large` ->
  mobilenetv4. Schema gained required `license`/`defaultLicense`; only consumer
  (`AIModelManagerModal.vue`) reads id/name/size/webgpu so it's non-breaking.
  Defaults intentionally UNCHANGED (conservative). 10 catalog-validation tests.
  Suite 1181 -> 1191.
- Deep audit (catalog + Vector Memory) found + fixed a real bug: the worker
  picked chat-vs-plain prompt format by repo-id substring, and the new base-named
  Qwen3 ids (no "instruct"/"chat"/"qwen" match) would've been prompted as raw
  completion models -> garbage. Extracted detection to pure
  `services/ai/textGenFormat.ts` (`isChatModel`, added `qwen`), worker imports it;
  added a catalog<->worker CONTRACT test (every text-gen catalog model must be
  chat-detected). Docs: added Vector Memory + Retrieve to `docs/nodes/ai.md`,
  fixed the Text Embed output type (plain number[], not Float32Array), appended a
  Phase-4 deep-audit section to `docs/agents/archive/AUDIT_2026-06-14.md`. (Note: ARCHITECTURE.md
  is an aspirational design doc, not a live map — see the audit's analysis note.)
  3 new tests. Suite 1191 -> 1194.
- `mod/p4-transfer` (transferable image data): replaced `Array.from(imageData.data)`
  with a Uint8ClampedArray payload whose ArrayBuffer is TRANSFERRED (zero-copy) to
  the AI worker. New pure `services/ai/imageTransfer.ts` `collectTransferables()`
  derives the postMessage transfer list; `sendToWorker` passes it; worker
  `toPixels()` uses the transferred array directly. Caller-owned ImageData is
  copied (not detached); audio stays number[] (never transferred). 4 tests.
  Vision round-trip is browser-only (folds into the v4 vision check).
  Suite 1194 -> 1198. (Audit follow-up: hardened collectTransferables to
  Array.isArray-guard non-array args.)
- `mod/p4-cache` (persistent storage): added `services/ai/modelStorage.ts` —
  OPFS/Cache-API detection, `preferredCacheBackend()`, memoized
  `requestPersistentStorage()` (wired into AIInference init), `getStorageEstimate()`
  (surfaced as a "GB free" line in AIModelManagerModal). Web-research finding
  drove scope: transformers.js v4 supports a custom cache (env.customCache) but
  OPFS shares the Cache API's per-origin quota + all-or-nothing eviction, so OPFS
  gives NO persistence win (only resumable downloads, upstream #1220 unimplemented)
  -> a naive OPFS backend is strictly worse than default and is DEFERRED; persist()
  is the real protection. 12 tests. Suite 1198 -> 1210.
  (Audit follow-up: persist() now requested from loadModel, not the constructor —
  engagement-timed — and a denied result is no longer cached forever: it retries
  on the next load since browsers grant on growing engagement. +1 test.)
- `mod/p4-webllm` (streaming WebGPU LLM): added `@mlc-ai/web-llm` 0.2.84
  (version/API network-verified). New "LLM (Streaming)" node + `WebLLMService`
  (one shared engine, per-node streaming state, injectable engine factory for
  tests), `webgpu.ts` capability gate, dedicated `webllm.worker.ts`. The ~14 MB
  runtime is dynamic-imported -> build confirms a SEPARATE ~6 MB lazy chunk, main
  bundle unchanged. Fire-and-latch: executor starts generation without awaiting,
  reads accumulated tokens per frame. Graceful no-WebGPU path (supported=false).
  Cleanup: gcWebLLMState + disposeAllWebLLMState (engine.unload + worker.terminate).
  13 tests (mock engine; jsdom's lack of WebGPU exercises the real gate). Phase 4
  is now code-complete. Suite 1210 -> 1224.
  (Audit follow-up: hardened WebLLMService against concurrent generations on the
  shared engine with the monotonic genToken pattern — supersede + bail-on-stale,
  same idiom as the render-loop race fix; +1 regression test. Suite 1224 -> 1225.)

### IN-BROWSER VALIDATION
**Automated browser check done (2026-06-15)** via Playwright + system Chrome
(`channel:'chrome'`, headless) against `npm run dev`:
- ✅ `self.crossOriginIsolated === true` (SharedArrayBuffer available) — COOP/COEP
  `same-origin`/`credentialless` headers confirmed served + honored; console logs
  `[LATCH] crossOriginIsolated=true`. **Item 1 cleared.**
- ✅ App mounts (title "LATCH", #app populated).
- ✅ **WebGPU available here** (`navigator.gpu.requestAdapter()` returns an adapter
  — Chrome→Metal on macOS), so WebLLM / transformers WebGPU paths CAN run in this
  env.
- ✅ **transformers.js v4 loads + runs a model** — imported `@huggingface/transformers@4.2.0`
  in the isolated page, ran `feature-extraction` on all-MiniLM-L6-v2 → real 384-dim
  embedding, no errors (threaded WASM). **Item 3 runtime cleared** (the worker uses
  the same pipeline API).

Still needs a manual (or heavier automated) pass — these need GB-scale downloads,
two peers, or graph interaction:
2. `onlyRenderVisibleElements` renders correctly when panning a large graph.
3b. transformers WebGPU *device* path + a couple refreshed catalog ids (Llama/Gemma
   may need a license click-through); image nodes still work after the
   transferable-ArrayBuffer change.
5. clasp v4 realtime send/receive + video chunking against a live CLASP server.
4. WebLLM node: pulse Generate → model downloads + tokens stream into Text; the
   model-manager "GB free" storage line renders.
Opt-in engine modes (dirty/deferred) also want in-app validation before any
default flip.

### Phase 3b - three r162 -> r184 (render-validated)
- `three` r162 -> r184 + `@types/three` 0.162 -> 0.184.1 (lockstep), WebGLRenderer
  path only. Small blast radius (scary breaks predate r162); only 6 TYPE-ONLY casts
  needed for stricter @types/three 0.184 (`texture.image`->`{}`,
  `renderer.properties.get()`->`unknown`) in ai.ts/visual.ts/TextureBridge.ts/
  ThreeRenderer.ts/MainOutputNode.vue — zero runtime change. @webgpu/types stays
  (from pixi.js). `tests/unit/config/three.test.ts` guards r184 + lockstep.
  Browser-validated: r184 WebGLRenderer+ShaderMaterial fixture returned the exact
  shader pixel [255,0,0,255] on WebGL2; app mounts with zero console errors.
  Phase 3 is now COMPLETE. Suite 1235 -> 1237.

### Phase 3c - clasp 3 -> 4 (drop-in)
- `@clasp-to/core` 3.3.2 -> 4.3.2. Verified (npm + first-party source) the used
  surface (`Clasp`/`ClaspBuilder`/`Value` in executors/clasp.ts + ClaspAdapter.ts)
  is identical in v4 — only additive changes (browser export field, optional set()
  3rd arg); deps unchanged; stayed on `core` (not `sdk`). Zero code changes;
  typecheck + build + suite green. `tests/unit/config/clasp.test.ts` guards the v4
  floor. Runtime send/receive vs a live CLASP server still wants a smoke test.
  Suite 1234 -> 1235.

### Phase 5 - Mobile / touch tier (started)
- `mod/p5-capability`: extended `utils/platform.ts` with a capability matrix —
  `webgpu`/`camera` caps, `isIOS`/`isAndroid`/`isMobile`, `getPlatformTier()`
  (electron/ios-web/android-web/desktop-web), and `getCapabilityStatus(cap)` ->
  {available, reason?, suggestion?} so nodes can show "unavailable here — use the
  desktop app / CLASP Bridge / Chromium" instead of failing. 9 matrix tests
  (navigator/window stubbed per tier). Suite 1225 -> 1234.
  Follow-up (deferred — design finding): wiring getCapabilityStatus into
  BaseNode.vue needs a per-platform requirement model, NOT a single capability key
  — serial/midi/ble work via the web API on web OR native on Electron, so a naive
  `requiresCapability:'webSerial'` would show a FALSE "unavailable" badge in
  Electron. Only webgpu (LLM) + camera (webcam) are platform-agnostic. See AUDIT.
- `mod/p5-audio-unlock`: pure `services/audio/audioUnlock.ts` (needsUserGesture /
  isAudioRunning / tryResumeAudio + ExtendedAudioState incl. iOS `interrupted`)
  wired into AudioManager — added `interrupted` state, a `needsUserGesture` flag in
  getState, an `unlock()` gesture entry point, and a `statechange` watcher that
  silently recovers on desktop / flags needs-gesture on iOS (detached in dispose).
  8 tests (mocked context). Follow-up: a UI "Enable Audio" button bound to
  audioManager.unlock(). Suite 1237 -> 1245.

### Next
**Phases 0-4 are code-complete and Phase 3 (all dep upgrades) is fully done.**
Remaining modernization:
- Phase 5 touch tier: `p5-touch-connect`, `p5-layout`, `p5-audio-unlock`, and the
  deferred `getCapabilityStatus`→BaseNode.vue wiring (needs the per-platform
  requirement model — see the capability-duality finding above).
- Phase 6 (Three TSL/WebGPU) — now UNBLOCKED (3b three r184 done; WebGPU confirmed
  available in this env). High risk / behind a flag with WebGL2 fallback.
Browser-validated so far: cross-origin isolation, transformers.js v4 model load,
three r184 WebGL render. Still want a real-browser pass for: WebLLM token stream
(GB download), transformers WebGPU device, clasp realtime (two peers), large-graph
pan (onlyRenderVisibleElements).

---

## Recent Session (2026-02-01) - CLASP Video Receive Fixes & Features

### Overview

Fixed three bugs in the CLASP video receive node's decoder pipeline, added direct address subscription mode, added peer failover, and added conditional control visibility to the base node system.

### Bug Fixes

#### 1. `description` field not decoded from transport (`videoChunker.ts`)
**Problem**: `decodeChunkFromTransport()` normalized the `data` field from ArrayBuffer/typed-array/base64 to Uint8Array but never converted the `description` field. When `description` arrived as an ArrayBuffer, it was invalid as a `BufferSource` for `VideoDecoder.configure()`, causing silent decoder config failures.

**Fix**: Extracted a `normalizeToUint8Array()` helper (handles Uint8Array passthrough, ArrayBuffer, typed array views, base64 strings). `decodeChunkFromTransport` now normalizes both `data` and `description` fields, and constructs the result object explicitly instead of using spread-cast.

#### 2. Decoder only configured once, never reconfigured (`clasp.ts`)
**Problem**: The receive executor checked `!s.decoderConfigured` — once configured, it never reconfigured even when a new codec description arrived (e.g. resolution change, encoder restart).

**Fix**: Removed `decoderConfigured` and `waitingForKeyframe` state flags. Now checks `decoder.state === 'configured'` directly. On keyframe with new `description`, the decoder is closed and recreated before reconfiguring (matches the working slab implementation pattern).

#### 3. `decoder.reset()` leaves decoder in limbo (`clasp.ts`)
**Problem**: On error, the executor called `decoder.reset()` which puts it back to "unconfigured" state but doesn't recreate it. The next frame tries to decode on an unconfigured decoder.

**Fix**: Replaced `reset()` with `close()` + `createReceiveDecoder()` — a new helper function that closes any existing decoder and creates a fresh `VideoDecoder` instance. Used in both the error callback and the assembler's decode error path.

#### 4. No peer failover when broadcaster disconnects (`clasp.ts`)
**Problem**: In room mode with auto-select, once a peer was chosen the node locked onto it permanently. If that broadcaster disconnected (presence → null), the node stayed subscribed to the dead stream address and never switched to another available broadcaster.

**Fix**: The presence callback now detects when the currently subscribed peer disconnects. It tears down the stream subscription, closes the decoder, and clears `currentPeerId`. On the next executor tick, auto-selection runs again and picks the next available broadcaster.

### New Features

#### Direct CLASP Address Mode (`clasp.ts`, `clasp-video-receive.ts`)
**Problem**: The receive node only supported room-based peer discovery. Users needed to subscribe directly to any CLASP stream address without room/presence overhead.

**Solution**: Added `videoMode` control (select: Room / Direct Address) and `address` control/input. In direct mode, the node subscribes directly to the provided CLASP address for stream chunks, skipping presence subscription entirely. Room mode retains existing behavior.

**Files Modified**:
- `registry/connectivity/clasp-video-receive.ts` — Added `videoMode` select, `address` text control + input, updated description/tips
- `engine/executors/clasp.ts` — Reads `videoMode`/`directAddress`, routes to `setupStreamSubscription()` directly or through room peer discovery

#### Conditional Control Visibility (`stores/nodes.ts`, `BaseNode.vue`)
**Problem**: All controls were always visible regardless of context. For the video receive node, room-specific controls (Room, Peer ID) showed in direct mode and vice versa.

**Solution**: Added `visibleWhen` field to `ControlDefinition`:
```typescript
visibleWhen?: { controlId: string; value: unknown }
```

`BaseNode.vue`'s `inlineControls` computed now filters out controls whose `visibleWhen` condition doesn't match. This is a generic mechanism available to all nodes.

**Applied to CLASP Video Receive**:
- Room, Peer ID → `visibleWhen: { controlId: 'videoMode', value: 'room' }`
- Address → `visibleWhen: { controlId: 'videoMode', value: 'direct' }`
- Connection, Mode, Enabled → always visible

### Executor Refactoring

The stream subscription setup was extracted into a `setupStreamSubscription(streamAddress)` closure used by both room and direct modes. The `VideoReceiveNodeState` interface was updated:
- **Added**: `videoMode`, `currentAddress`
- **Removed**: `decoderConfigured`, `waitingForKeyframe`

A new `createReceiveDecoder(nodeId)` module-level function encapsulates decoder creation with proper output/error callbacks, replacing inline `new VideoDecoder(...)` calls.

### Files Modified

| File | Changes |
|------|---------|
| `services/clasp/videoChunker.ts` | Added `normalizeToUint8Array()` helper, fixed `decodeChunkFromTransport` to normalize `description` |
| `registry/connectivity/clasp-video-receive.ts` | Added `videoMode` select, `address` control/input, `visibleWhen` conditions, updated info |
| `engine/executors/clasp.ts` | Fixed decoder reconfiguration, error recovery, added peer failover, added direct address mode, refactored stream setup |
| `stores/nodes.ts` | Added `visibleWhen` to `ControlDefinition` interface |
| `components/nodes/BaseNode.vue` | `inlineControls` computed now filters by `visibleWhen` |

### Typecheck Status
- All modified files pass typecheck (only pre-existing `.vue` module resolution warnings remain)

---

## Recent Session (2026-01-20) - Node Implementation & Improvements

### Overview

Implemented missing node functionality and improvements based on the LATCH Node Implementation Plan. Four priority areas addressed:

1. **MediaPipe Audio Classification** - Full implementation (was placeholder)
2. **3D Depth Buffer Rendering** - Now functional with includeDepth control
3. **HTTP Request Timeout** - AbortController-based timeout support
4. **Connection Retry Logic** - Exponential backoff in BaseAdapter

### Priority 1: MediaPipe Audio Classification (High Impact)

**Problem**: Node existed but executor returned "Not implemented" placeholder values.

**Solution**: Full implementation using `@mediapipe/tasks-audio` package with YAMNet model.

**Files Modified**:

| File | Changes |
|------|---------|
| `package.json` | Added `@mediapipe/tasks-audio` dependency |
| `services/ai/MediaPipeService.ts` | Added `AudioClassifier` type, `AudioClassificationResult` interface, `audioFilesetResolver`, `AUDIO_WASM_URL`, `ensureAudioFileset()`, `loadAudioClassifier()`, `classifyAudio()` with 16kHz resampling, updated `dispose()`, `isLoaded()`, `isLoading()` |
| `engine/executors/ai.ts` | Full `mediapipeAudioExecutor` with AudioBufferService integration, `SPEECH_CATEGORIES` and `MUSIC_CATEGORIES` constants for detection, `disposeAudioClassifierNode()` cleanup, updated `disposeAINode()` |

**Key Implementation Details**:
- Audio resampling from source sample rate to 16kHz (YAMNet requirement)
- 521 audio categories classification (speech, music, environmental sounds)
- `isSpeech`/`isMusic` outputs derived from category pattern matching
- Rate-limited classification (configurable interval)
- Per-node AudioBufferService state management

### Priority 2: 3D Depth Buffer Rendering (Medium Impact)

**Problem**: `includeDepth` control existed but depth output was always `null`.

**Solution**: Use `renderer.render()` instead of `renderToCanvas()` when depth requested.

**File Modified**: `engine/executors/3d.ts`

```typescript
// Before: Always used canvas mode
renderer.renderToCanvas(scene, camera, width, height)
outputs.set('depth', null)

// After: Uses render targets when depth needed
if (includeDepth) {
  const result = renderer.render(scene, camera, ctx.nodeId, width, height, true)
  outputs.set('texture', result.texture)      // WebGLTexture
  outputs.set('depth', result.depthTexture)   // WebGLTexture (0=near, 1=far)
} else {
  renderer.renderToCanvas(scene, camera, width, height)
  outputs.set('texture', renderer.getCanvas()) // HTMLCanvasElement
  outputs.set('depth', null)
}
```

### Priority 3: HTTP Request Timeout (Quick Win)

**Problem**: No timeout support - requests could hang indefinitely.

**Solution**: AbortController-based timeout with configurable duration.

**Files Modified**:

| File | Changes |
|------|---------|
| `registry/connectivity/http-request.ts` | Added `timeout` control (default: 30000ms, range: 1000-120000ms) |
| `engine/executors/http.ts` | Added AbortController with timeout, improved error messages for timeout vs other errors |

**Key Code**:
```typescript
const controller = new AbortController()
const timeoutId = setTimeout(() => controller.abort(), timeout)
const response = await fetch(url, { ...options, signal: controller.signal })
clearTimeout(timeoutId)
```

### Priority 4: Connection Retry Logic (Reliability)

**Problem**: No built-in retry mechanism for initial connections.

**Solution**: Added `connectWithRetry()` to BaseAdapter with exponential backoff.

**File Modified**: `services/connections/adapters/BaseAdapter.ts`

```typescript
async connectWithRetry(
  maxRetries: number = 3,
  baseDelay: number = 1000,
  maxDelay: number = 10000
): Promise<void>
```

**Features**:
- Exponential backoff: `baseDelay * 2^attempt`
- Maximum delay cap
- 10% jitter to prevent thundering herd
- Inherited by all adapters (WebSocket, MQTT, OSC)

### Documentation Updates

**Files Modified**:

| File | Changes |
|------|---------|
| `docs/nodes/connectivity.md` | Added platform requirements table (OSC UDP, Serial, BLE, MIDI browser support), updated HTTP Request to document timeout control |
| `docs/nodes/ai.md` | Updated Audio Classifier implementation description |

**Platform Requirements Table Added**:
| Feature | Browser Support | Workaround |
|---------|-----------------|------------|
| OSC (UDP) | WebSocket only | Use OSC/WebSocket bridge |
| Serial Port | Chrome, Edge, Opera | Use Electron build |
| Bluetooth LE | Chrome, Edge, Opera | Use Electron build |
| MIDI | Chrome, Edge, Opera, Safari | Firefox unsupported |

### Deep Audit Fixes (Same Session)

Post-implementation deep audit identified and fixed the following issues.

**Final Audit Status (3rd pass)**: All components verified working correctly.
- ✅ MediaPipeService audio implementation - YAMNet model loading, 16kHz resampling
- ✅ AI executor memory management - audioClassifierState cleanup in disposeAllAINodes/gcAIState
- ✅ 3D depth buffer - render() method with depth textures when includeDepth=true
- ✅ HTTP timeout - AbortController with configurable timeout control
- ✅ BaseAdapter retry - exponential backoff with jitter
- ✅ Node definitions - classifyInterval control present, timeout control present
- ✅ Documentation - all versions/controls documented correctly
- ✅ Typecheck: Passing
- ✅ Tests: 812 passed | 11 todo (823 total)

#### Critical Memory Leak Fixed
**Problem**: `audioClassifierState` Map was not being cleaned up in `disposeAllAINodes()` and `gcAIState()`, causing memory leaks when audio classifier nodes were deleted.

**Fix**: Added `audioClassifierState` cleanup to both functions:
- `disposeAllAINodes()` - Now disconnects all audio classifier AudioBufferServices and clears the Map
- `gcAIState()` - Now properly disposes orphaned audio classifier state for deleted nodes

#### Missing Node Definition Control
**Problem**: Executor referenced `classifyInterval` control but node definition didn't have it.

**Fix**: Added `classifyInterval` control to `registry/ai/mediapipe-audio/definition.ts` (default: 500ms, range: 100-5000ms).

#### Documentation Version Mismatch
**Problem**: HTTP Request node version in docs (1.0.0) didn't match definition (2.0.0).

**Fix**: Updated `docs/nodes/connectivity.md` to show correct version 2.0.0.

---

## Recent Session (2026-01-20) - Keyboard & Synth Nodes, Audio Restart Fix

### New Nodes Implemented

#### Keyboard Node (`registry/inputs/keyboard/`)
Virtual piano keyboard for MIDI note input with brutalist styling:
- **Styling**: Sharp edges, flat colors (cream keys, charcoal black keys, gray frame), no rounded corners
- **Features**: 25/49/61/88 key sizes, octave shift, velocity sensitivity, computer keyboard input
- **Outputs**: `note` (MIDI number), `velocity` (0-127), `gate` (boolean), `noteOn` (trigger)
- **Component**: `PianoKeyboard.vue` - reusable across flow view and control panel

**Files Created**:
- `components/controls/PianoKeyboard.vue` - Reusable brutalist piano component
- `registry/inputs/keyboard/definition.ts` - Node definition
- `registry/inputs/keyboard/KeyboardNode.vue` - Flow view component with header
- `registry/inputs/keyboard/index.ts` - Module exports

#### Synth Node (`registry/audio/_synth/`)
MIDI-driven polyphonic synthesizer using Tone.js:
- **Instruments**: Sine, Moog Bass, Piano, Organ, Pluck, Pad
- **Controls**: Volume, Attack, Decay, Sustain, Release (with RotaryKnob UI)
- **Instrument-specific**: Moog has filter cutoff/resonance/envelope, Pad has modulation index
- **Inputs**: `note`, `velocity`, `gate`, `trigger`
- **Output**: `audio` (Tone.js node for audio routing)

**Files Created**:
- `registry/audio/_synth/index.ts` - Node definition with instrument configs
- `registry/audio/_synth/SynthNode.vue` - Custom component with 3-column knobs grid

### Execution Engine Integration

Added executors for keyboard and synth nodes:

**Keyboard Executor** (`engine/executors/index.ts`):
- Outputs `note`, `velocity`, `gate`, `noteOn` from node controls
- Values set by Vue component on key press

**Synth Executor** (`engine/executors/audio.ts`):
- Receives note/velocity/gate from connected nodes
- Creates Tone.js synth voices (Synth, MonoSynth, FMSynth, AMSynth)
- Gate edge detection for note on/off
- Proper voice cleanup with release scheduling

### Control View Integration

- Added keyboard to `controlNodeTypes` in `ControlPanelView.vue`
- Keyboard renders with PianoKeyboard component
- Full note on/off handling in control view

### Priority-Based Auto-Layout (`stores/ui.ts`)

Added smart auto-layout system for control panel:
- `NODE_TYPE_PRIORITY` - Higher priority nodes placed first (main-output: 100, keyboard: 10)
- `NODE_TYPE_DEFAULT_SIZE` - Type-specific default dimensions
- `autoLayoutAll()` - Rearranges all controls by priority
- Keyboard special case: always placed at bottom, full width

### CRITICAL: Audio Restart Fix

**Problem**: Audio wouldn't restart after stopping and starting a flow.

**Root Cause**: Tone.js nodes become permanently unusable after `.dispose()`, but the caching system returned disposed nodes instead of creating new ones.

**Fixes Applied**:

1. **`getOrCreateNode()`** - Now checks if cached node is disposed:
   ```typescript
   if (node && (node as { disposed?: boolean }).disposed) {
     audioNodes.delete(nodeId)
     node = undefined
   }
   ```

2. **`disposeAllAudioNodes()`** - Now clears ALL state maps:
   - `synthState` - synth voices
   - `beatState` - beat detection
   - `playerState` - audio players (with disposal)
   - `svfState` - SVF filters (with disposal)
   - `pitchState` - pitch detection
   - `parametricEqState` - parametric EQ (with disposal)
   - `wavetableState` - wavetable oscillators (with disposal)

3. **`audioPlayerExecutor`** - Added disposed player detection to force reload

4. **`AudioManager.resume()`** - Resumes suspended AudioContext on restart

### Bug Fixes

- **Keyboard header width**: Extended to cover handles area with `background: #4b5563` on node
- **Synth node layout**: Made compact with 3-column knobs grid, reduced padding
- **Excessive logging**: Removed debug `console.log` from EqualizerNode, equalizer/trigger executors

### Files Modified

| File | Changes |
|------|---------|
| `engine/executors/audio.ts` | Synth executor, disposed node detection, state cleanup |
| `engine/executors/index.ts` | Keyboard executor, removed trigger logging |
| `registry/inputs/index.ts` | Export keyboard node |
| `registry/audio/index.ts` | Export synth node |
| `registry/components.ts` | Register KeyboardNode, SynthNode |
| `stores/flows.ts` | Added 'keyboard', 'synth' to specialNodeTypes |
| `composables/usePersistence.ts` | Added 'keyboard', 'synth' to specialNodeTypes |
| `stores/ui.ts` | Priority constants, auto-layout, default sizes |
| `views/ControlPanelView.vue` | Keyboard template, handlers |
| `services/audio/AudioManager.ts` | Added `resume()` method |
| `registry/debug/equalizer/EqualizerNode.vue` | Removed debug logging |

### RESOLVED: Texture Display in OUTPUT Nodes (2026-01-20)

**Problem**: Shaders and 3D renders would work in editor preview but show "No Input" in OUTPUT nodes.

**Root Cause**: Vue reactivity issue - `Object.fromEntries()` conversion in ExecutionEngine lost THREE.Texture identity, causing textures to not be retrievable from the reactive store.

**Solution**:
1. Added direct texture access methods to ExecutionEngine (`getNodeTexture()`, `getNodeOutputs()`, `getAllNodeOutputs()`)
2. MainOutputNode and TexturePreview now get textures directly from ExecutionEngine's internal Map (bypasses Vue reactivity)
3. Use `ThreeShaderRenderer.renderToCanvas()` for GPU-to-canvas display

**Key Files Modified**:
- `ExecutionEngine.ts` - Added direct Map access methods
- `MainOutputNode.vue` - Reads texture from engine directly, uses canvas 2D
- `TexturePreview.vue` - Same pattern as MainOutputNode

**Infrastructure Added** (for future 2D compositing):
- `UnifiedRenderer.ts` - PixiJS 8 + Three.js shared WebGL context
- `TextureBridge.ts` - Texture format conversion (Three ↔ PixiJS)

---

## Recent Session (2026-01-20) - MediaPipe Nodes & Function Editor

### New MediaPipe Nodes Implemented

Added three new MediaPipe-based AI nodes with custom Vue components:

| Node | Description | Outputs |
|------|-------------|---------|
| **Selfie Segmentation** | Separates person from background | mask, detected, loading |
| **Gesture Recognition** | Recognizes hand gestures (thumbs up, peace, fist, etc.) | gesture, confidence, landmarks, handedness |
| **Audio Classification** | Classifies audio (speech, music, animals, etc.) | category, confidence, isSpeech, isMusic |

**Files Created**:
- `registry/ai/mediapipe-segmentation/` - Definition, Vue component, index
- `registry/ai/mediapipe-gesture/` - Definition, Vue component, index
- `registry/ai/mediapipe-audio/` - Definition, Vue component, index

**MediaPipeService Extensions** (`services/ai/MediaPipeService.ts`):
- Added `loadImageSegmenter()` and `segmentImage()` methods
- Added `loadGestureRecognizer()` and `recognizeGestures()` methods
- Added `SegmentationResult` and `GestureResult` interfaces

### Function Node Custom UI

Added custom Vue component with embedded Monaco editor for the Function node:

- **FunctionNode.vue**: Collapsible Monaco editor directly in node
- **CodeEditorModal.vue**: Full-screen modal editor opened from Properties panel
- Monaco editor with JavaScript syntax highlighting, dark theme
- Help panel with available variables (`inputs.a`, `time`, `getState`/`setState`)
- Save/reset functionality with unsaved changes warning

**Files Created**:
- `registry/code/_function/FunctionNode.vue`
- `components/modals/CodeEditorModal.vue`

**Files Modified**:
- `stores/ui.ts` - Added `codeEditorOpen`, `codeEditorNodeId` state
- `components/layout/PropertiesPanel.vue` - Added "Open Code Editor" button
- `App.vue` - Registered CodeEditorModal

### Bug Fixes

#### Parametric EQ Touch/Click Offset
**Problem**: EQ band control points were offset from cursor position in the node (worked fine in Control Panel).

**Root Cause**: Canvas CSS size (`width: 100%`) differs from internal resolution (`props.width/height`). Mouse coordinates weren't scaled.

**Fix** (`components/controls/EQEditor.vue`):
```typescript
const scaleX = props.width / rect.width
const scaleY = props.height / rect.height
const x = (e.clientX - rect.left) * scaleX
const y = (e.clientY - rect.top) * scaleY
```

#### EQ Node Drag Prevention
**Problem**: Clicking EQ bands would drag the entire node instead of the individual control points.

**Fix**: Added `.stop` modifiers to canvas pointer events and `@mousedown.stop`/`@touchstart.stop` to prevent Vue Flow from capturing events.

#### MediaPipe Segmentation Mask Detection
**Problem**: Segmentation overlay wasn't showing - mask always appeared empty.

**Root Cause**: MediaPipe selfie segmenter outputs category 0 (background) or 1 (person), not 0 or 255. Check `maskData[i] > 128` was always false.

**Fix** (`MediaPipeSegmentationNode.vue`): Changed to `maskData[i] > 0`.

#### MediaPipe Overlay Text Cutoff
**Problem**: Status text on MediaPipe node overlays was being clipped at edges.

**Fix** (`registry/ai/utils/mediapipe-drawing.ts`):
- Added semi-transparent background to `drawLabel()` for readability
- Added `maxWidth` option with text truncation
- Updated all nodes to use proper margins (6px from edges)

### Multi-Hand Tracking Enhancement
Updated hand tracking to show all detected hands (not just the first):
- Added `allHands` output to `mediapipeHandExecutor`
- `MediaPipeHandNode.vue` iterates over all hands and draws each with handedness-based coloring

---

## Previous Session (2026-01-20)

### Attempted Texture Rendering Pipeline Fixes (PARTIAL SUCCESS)

**Problem**: Shaders rendered blank/black everywhere - both in shader editor preview AND output nodes showed "No Input".

**Partial Fix**: Shader editor preview now works. Main execution flow still broken.

**Root Cause**: After migrating to Three.js-based rendering (`ThreeShaderRenderer`), several components still used the OLD `ShaderRenderer`:
1. `MainOutputNode.vue` read from `ShaderRenderer.getCanvas()` while actual rendering went to `ThreeShaderRenderer`
2. AI executors didn't handle `THREE.Texture` inputs (only legacy `WebGLTexture`)
3. Shader editor preview animation loop wasn't starting (canvas inside `v-if` wasn't ready on `onMounted`)

**Fixes**:

| File | Issue | Fix |
|------|-------|-----|
| `MainOutputNode.vue` | Using wrong renderer | Changed from `getShaderRenderer()` to `getThreeShaderRenderer()`, added proper `THREE.Texture` handling |
| `ai.ts` | No `THREE.Texture` support | Added `isThreeTexture()` check and `threeTextureToImageData()` conversion function |
| `ai.ts` | Creating unnecessary WebGL context | Changed `isWebGLTexture()` and `webglTextureToImageData()` to use `ThreeShaderRenderer.getContext()` |
| `TexturePreview.vue` | Using legacy renderer for WebGLTexture | Changed to use `ThreeShaderRenderer.createTextureFromWebGL()` |
| `ShaderEditorModal.vue` | Animation loop not starting | Changed from `onMounted` to `watch(shaderEditorOpen)` with `nextTick` to wait for canvas |
| `ThreeShaderRenderer.ts` | `setSize()` called during render | Removed `setSize()` call in `render()` method - render targets already have correct size |
| `ShaderRenderer.ts` | No way to check if initialized | Added `hasShaderRenderer()` function to avoid creating renderer for cleanup |
| `visual.ts` | Creating legacy renderer for cleanup | Made legacy renderer cleanup conditional with `hasShaderRenderer()` |
| `App.vue` | Console spam from AI progress | Added 10% interval throttling to AI auto-load progress logs |

### Previous Shader System Fixes (same session)

**Problem**: Shaders would render blank/black with no visible error when compilation failed.

**Root Causes**:
1. Three.js logs shader compilation errors to console but doesn't throw exceptions
2. Shader cache key only used first 100 characters of code, causing stale shaders when edits occurred after char 100
3. `samplerCube` type was missing from several places in the shader pipeline

**Fixes** (`ThreeShaderRenderer.ts`, `visual.ts`, `ShaderPresets.ts`):
- Added console.error interception during shader compilation to capture Three.js error messages
- Changed shader cache key from `code.substring(0,100)` to djb2 hash of full code
- Added complete `samplerCube` support throughout shader system

---

## Previous Session (2026-01-19)

### Bugs Fixed

#### 1. MediaPipe Timestamp Mismatch Error
**Problem**: When playback stopped and restarted, MediaPipe nodes (Hand, Face, Pose, Object Detection) would fail with:
```
Packet timestamp mismatch on a calculator receiving from stream "norm_rect".
Current minimum expected timestamp is 48901901 but received 22900.
```

**Root Cause**: MediaPipe requires monotonically increasing timestamps. When playback restarts, `ctx.totalTime` resets to 0, causing timestamps to go backwards.

**Fix**: Added timestamp tracking and automatic landmarker reset in `MediaPipeService.ts`:
- Track last timestamp per task type
- Detect when timestamp goes backwards significantly
- Reset landmarker when timestamp resets (playback restart)
- Ensure timestamps are always monotonically increasing

**Files Modified**: `src/renderer/services/ai/MediaPipeService.ts`

#### 2. WebcamCapture OverconstrainedError
**Problem**: Repeated `OverconstrainedError` when starting webcam capture.

**Fix**: Changed `deviceId` constraint from `exact` to `ideal` in `WebcamCapture.ts:67-85`. This prevents errors when:
- The requested device is unavailable
- The device ID is 'default'
- Device enumeration hasn't completed yet

**Files Modified**: `src/renderer/services/visual/WebcamCapture.ts`

#### 3. Build Errors (TypeScript)
Fixed multiple TS errors across files:
- **AssetBrowser.vue**: Removed unused imports (`computed`, `watch`), prefixed unused params
- **useDeviceEnumeration.ts**: Removed unused `onUnmounted` import and subscription variables
- **MediaPipeService.ts**: Fixed `InstanceType` errors with MediaPipe's private constructors
- **AudioBufferService.ts**: Fixed interface and type casting issues for Tone.js integration

### Comprehensive Audits & Fixes Completed

Five parallel audit agents analyzed the codebase and identified 68+ issues across 42 files. **All critical and high-priority memory leak issues have been fixed** (see "Resource Management Fixes" section below). Lower-priority items (type safety, validation, edge cases) are documented in "Known Issues / Future Work".

| System | Critical/High Issues | Status |
|--------|---------------------|--------|
| Shader | displayMaterial leak, effectShaders not disposed | **FIXED** |
| BLE/Connectivity | Event listener accumulation, BLE characteristic handlers not removed | **FIXED** |
| MediaPipe/AI | disposedNodes tracking, STT cleanup, gcAIState | **FIXED** |
| Execution Engine | GC integration, disposal calls for all executors | **FIXED** |
| 3D | CanvasTexture leak, material disposal in mesh creators, GLTF URL change leak | **FIXED** |
| Audio | GC for all state maps (beat, SVF, pitch, parametricEQ, wavetable) | **FIXED** |
| Visual | Webcam snapshot cleanup, shader material cacheKey leak | **FIXED** |

---

## Key Architecture

### Node System
- **Registry**: `src/renderer/registry/` - Node definitions by category
- **Executors**: `src/renderer/engine/executors/` - Runtime behavior
- **Components**: `src/renderer/components/nodes/` - Vue components
- **Engine**: `src/renderer/engine/ExecutionEngine.ts` - Graph execution

### Services
- **Audio**: `src/renderer/services/audio/` - AudioManager, AudioBufferService
- **Visual**: `src/renderer/services/visual/` - WebcamCapture, ThreeShaderRenderer
- **AI**: `src/renderer/services/ai/` - AIInference, MediaPipeService
- **Connections**: `src/renderer/services/connections/` - BLE, Serial, MIDI, OSC, etc.

### Stores
- **flows.ts**: Graph state (nodes, edges, viewports)
- **runtime.ts**: Execution state
- **ui.ts**: UI state (panels, selection)
- **assets.ts**: Asset management

---

## Resource Management Fixes (2026-01-19)

Following a comprehensive audit of 68+ issues across 42 files, the following resource management fixes were implemented:

### Phase 1: Core Engine Integration (`ExecutionEngine.ts`)
- Added GC calls: `gcAudioState`, `gcVisualState`, `gcCodeState`, `gc3DState`, `gcConnectivityState`, `gcAIState`, `gcNodeMetrics`
- Added disposal calls: `disposeAllCodeNodes`, `disposeAll3DNodes`, `disposeAllConnectivityNodes`, `disposeAllAINodes`
- Integrated node metrics garbage collection into graph updates

### Phase 2: Connectivity Executor (`connectivity.ts`)
- Added `midiNoteOffTimeouts` Map to track MIDI timeouts
- Added `bleCharacteristicHandlers` Map to track BLE event listeners
- Nullify WebSocket/MQTT/OSC handlers before closing connections
- Proper BLE characteristic event listener cleanup (removeEventListener + stopNotifications)
- Full `gcConnectivityState()` function for orphaned network resources

### Phase 3: AI Executor (`ai.ts`)
- Added `disposedNodes` Set to prevent async callbacks on disposed nodes
- Added `gcAIState()` for cleaning up nodeCache, pendingOperations, sttState

### Phase 4: Visual/Shader Services
- `ShaderRenderer.ts`: Fixed framebuffer cleanup order (texture before framebuffer)
- `ThreeRenderer.ts`: Explicit depth texture disposal
- `ThreeShaderRenderer.ts`: Effect shaders and display material disposal
- `visual.ts`: Webcam snapshot and pending asset loads cleanup
- `visual.ts`: Fixed duplicate shader material key leak (cacheKey cleanup)

### Phase 5: 3D Executor (`3d.ts`)
- Added `canvasTextures` Map to track Three.js CanvasTexture instances
- Updated `convertToThreeTexture()` to cache and track canvas textures
- Updated `dispose3DNode()`, `disposeAll3DNodes()`, and `gc3DState()` to properly dispose canvas textures
- Fixed material disposal in all mesh creators (box, sphere, plane, cylinder, torus) - old materials now disposed when new material is assigned
- Fixed GLTF loader URL change leak:
  - Added `loadedGLTFUrls` Map to track loaded URL per node
  - Added `disposeGLTFGroup()` helper to properly traverse and dispose geometry/materials
  - GLTF loader now detects URL changes and disposes old model before loading new one
  - Updated disposal functions to use helper and clean up URL tracking

### Phase 6: Audio Services
- `AudioBufferService.ts`: Track owned MediaStream for proper track stopping

### Phase 7: Connection Adapters
- `WebSocketAdapter.ts`: Nullify handlers before close
- `BleAdapter.ts`: Track and remove `gattserverdisconnected` listener
- `MqttAdapter.ts`: Unsubscribe from topics before dispose (using `.keys()` for Map iteration)

### Phase 8: Vue Components
- `RotaryKnob.vue`: `onUnmounted` cleanup for mouse listeners
- `FlowTabs.vue`: Context menu listener cleanup
- `EditorView.vue`: `connectionErrorTimeout` cleanup

### Phase 9: Stores
- `runtime.ts`: Added `gcNodeMetrics()` method for cleaning up metrics of deleted nodes

---

## Session 2026-01-19 (Continued) - Lower Priority Audit Fixes

The following lower-priority items from the audit have been fixed:

### Shader System Fixes

| Item | Fix |
|------|-----|
| Regex recompiled every call | **FIXED** - Moved `UNIFORM_REGEX` and `BUILT_IN_UNIFORMS` to module-level constants |
| Animation frame cleanup edge case | **FIXED** - Added `isUnmounted` flag to prevent callbacks after unmount |
| No actual debounce implemented | **FIXED** - Added 300ms debounce to `handleCodeChange()` with proper cleanup |
| `samplerCube` not distinguished | **FIXED** - Added `samplerCube` as distinct type in `UniformDefinition` and parsing |
| Fragile name-based inference | **FIXED** - Added word-boundary matching to avoid false positives like "collideDamage" |
| **Shader errors render blank** | **FIXED** - Three.js logs errors but doesn't throw; added console.error interception to detect compilation failures |
| **Stale shader cache** | **FIXED** - Changed cache key from `code.substring(0,100)` to full code hash (djb2) to detect all code changes |
| `samplerCube` in `injectUniformDeclarations` | **FIXED** - Added missing case for samplerCube uniform injection |
| `samplerCube` uniform creation | **FIXED** - Added samplerCube handling in `ThreeShaderRenderer.compileShader()` |
| `ThreeShaderUniform` interface | **FIXED** - Added `samplerCube` to type union |

### 3D System Fixes

| Item | Fix |
|------|-----|
| Hardcoded 512x512 texture dimensions | **FIXED** - Added optional `width`/`height` parameters to `convertToThreeTexture()` |
| Group node clones every frame | **FIXED** - Added `groupState` tracking to only reclone when inputs change, proper material disposal |

### Audio System Fixes

| Item | Fix |
|------|-----|
| `autoCorrelate()` mutates input buffer | **FIXED** - Now copies to `processed` array before modifying |
| SVF drive toggle cleanup | **FIXED** - Properly disposes drive node when amount changes from >0 to 0 |
| Parametric EQ chain cleanup | **FIXED** - Added explicit chain disconnection in `disposeParametricEq()` |
| Oscillator volume no bounds | **FIXED** - Added `-96 dB` to `+6 dB` clamping |
| Audio player state on failed load | **FIXED** - Properly resets `state.player` to null on load errors |

---

## Known Issues / Future Work

### Architecture Improvements

1. **Race Conditions**: Graph updates and model loading have potential races (partially mitigated)
2. **Cache Size Limits**: Consider adding LRU eviction for unbounded caches (`textureDataCache`, `canvasTextureCache`)
3. **Error Handling**: Some error paths could be more robust with proper logging
4. **Type Safety**: Several unsafe `as` casts in executors could use runtime validation

---

## Development Commands

```bash
# Install dependencies
npm install

# Development server
npm run dev

# Build for production
npm run build

# Run tests
npm test

# Type check
npm run typecheck
```

---

## Contact

Project: LATCH - Live Art Tool for Creative Humans
Repository: lumencanvas/latch

## Theme/UX audit (2026-06-16) — "doesn't follow the theme"
The theme (tokens.css) is **monospace (JetBrains Mono) + teal `--color-primary-*`
+ brutalist hard-offset shadows (`Npx Npx 0`) + flat fills**. Mono is applied
app-wide (good). Drift found: (1) **off-palette colors** — a purple `#A855F7`
used ~19× as an "AI brand" accent (clashing with teal), plus stray indigos/
oranges/wrong-teal `#00d4aa`, and many hardcoded neutrals/semantic hexes instead
of tokens; (2) **soft blurred shadows** (`0 Npx Npx rgba`) instead of the
brutalist offset in many components; (3) **gradients** where the theme is flat.
- **DONE:** recolored the worst offender — the **AI purple → teal** across the AI
  Model Manager, the header "LOAD LOCAL AI" button, and the sidebar "Load Models"
  button (browser-verified teal). Also wired the dead `ConnectionSidebar` in as a
  **"Links" sidebar tab** (Nodes/Assets/Links) so it's viewable — keep it.
- **Remaining drift (follow-up):** purple still in `EQEditor.vue`,
  `ConnectionSelect.vue`, `ControlPanelView.vue`; systemic soft-shadow → brutalist
  cleanup; tokenize the many hardcoded neutral/semantic hexes; flatten gradients.
  A token pass (and maybe a lint rule banning raw hex in components) would lock it in.
