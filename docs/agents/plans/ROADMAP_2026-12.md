# LATCH roadmap, December 2026: one plan, verified against the code

Written 2026-11-30 on branch `post-1.7` (3 commits on top of `origin/main` d8248a5 = 1.7.0, live on
latch.design). **This is the plan of record.** It replaces, for sequencing and status:

- `plans/MASTER_PLAN.md` (the README's phases 0–11; Phase 10/11 leftovers are carried here, §2.1)
- `plans/ROADMAP_2026-06-28.md` (June's canonical order; its phases 2–9 are checked here, §2.2)
- `plans/NODE_PARITY_PLAN_2026-11.md` §7 and §11 (still the design reference for each node item;
  this file owns order and status, §2.3)

Design detail stays in the older docs (parity plan §5 for node specs, `SUBFLOW_RUNTIME_2026-11.md`
for subflows, `AUDIT_2026-11-30_1.7.0.md` for the CONDUYT findings). This file says what is done,
what is left, in what order, and what the maintainer has to decide.

Sizes: **XS** under half a day, **S** about a day, **M** 2–4 days, **L** 1–2 weeks.

> **Parity check (2026-12-02):** `PARITY_CHECK_2026-12-02.md`. The November gap list is closed except
> physics, splats, depth mesh, WebXR and LUTs. New hackbuild packages proposed: `live2d` (needs the
> maintainer: Cubism Core's licence), `act` (speech-timed gestures), `audio-dsp`, `motion-match` +
> `mover`; `motion-net` skipped (CC BY-NC weights).
>
> **Status (2026-12-08):** stale rows in §2–§4 brought up to date against the code. The deferred
> items (§5) each have a plan in `DEFERRED_WORK_2026-12.md`; the runtime track is
> `RUNTIME_TARGETS_2026-12.md` and `RUNTIME_NATIVE_RUST_2026-12.md`.
>
> **Status (2026-12-07, night):** 1.18.0 shipped (672b994b, tag v1.18.0): FFmpeg frames, the
> import prompt for files that reach devices or the network, subflow presets and agent tools.
> Left: hardware checks.
>
> **Status (2026-12-07, later):** on `post-1.17.0`: FFmpeg Extract Frames and Frames to Video, the
> import prompt for code-free files that reach devices or the network, subflow presets and scenes,
> subflow agent tools (decisions 53–55). Next: a cold review, then 1.18.0.
>
> **Status (2026-12-07):** 1.17.0 shipped (7610d85a, tag v1.17.0): VR and AR, XR Input, every
> setting in the Properties panel, the review's fixes. What's left needs his decision or hardware.
>
> **Status (2026-12-06, later):** post-1.16.0 cold-reviewed; the two medium and seven low
> findings are fixed (d36c7138, `AUDIT_2026-12-06_post-1.16.0.md`), plus a VR example. It waits
> on his word: 1.16.1 or 1.17.0.
>
> **Status (2026-12-06, late night):** 1.16.0 shipped (17e32186, tag v1.16.0). On local
> `post-1.16.0`: every setting of a custom-layout node back in the Properties panel (13 nodes,
> 6afbd1f7; a 1.16.1 candidate) and **5.12 WebXR** built (ff5fa517), verified with IWER; a real
> headset check is the maintainer's. The roadmap's §5 is then done.
>
> **Status (2026-12-06, night):** on local `post-1.15.0`: the cold review's six findings fixed
> (`AUDIT_2026-12-06_post-1.15.0.md`), Character Chat's input budget, **5.11 Physics** (Physics
> World + Physics Body, Rapier). Next: 5.12 WebXR (`plans/WEBXR_5.12_2026-12-06.md`). Release
> (1.16.0) waits on the maintainer's word.
>
> **Status (2026-12-06):** 1.15.0 shipped (318740e9, tag v1.15.0). On local `post-1.15.0`:
> decisions 40–46 below, MediaPipe 1.3, character memory, gestures over the idle, and the Live2D
> arms fix (elbows forward no longer fling Natori's arms out). Next: Character Chat's input
> budget, then 5.11 Physics, 5.12 WebXR (HANDOFF 2026-12-06, later).
>
> **Status (2026-12-05, night):** 1.14.0 shipped (598a3eb9, tag v1.14.0) and was audited after
> release (`AUDIT_2026-12-05_1.14.0-release.md`). On local `post-1.14.0`: Natori's arms fixed
> (cc807a35), **5.9 Depth to 3D** (`depth-mesh-3d`, two examples) and **5.10 Gaussian Splat**
> (`splat-3d`, Spark, a Galaxy sample). Release (1.15.0, or 1.14.1 from cc807a35 alone) waits on
> the maintainer's word. W6 under way: lint at zero warnings (CI fails on any), vacuous tests
> replaced, all 39 untested nodes tested (fixing Pitch Detect, Beat Detect, the MediaPipe nodes,
> BLE send and Buzz errors), dirty mode deleted, TypeScript 6 + vue-tsc 3 (TS 7 can't host vue-tsc
> yet). Left of W6: the 15 nodes run under half their code (HANDOFF 2026-12-05 night).
>
> **Status (2026-12-05, later):** on local `release-1.14.0` (from main after 1.13.0): lazy
> libraries say why they didn't load and retry (the stale-tab Spark Fountain report); the Audio
> Classifier's Scores output; MediaPipe nodes draw every declared port; five listening examples;
> the **Live2D node** (Framework 5-r.4 on the CDN's Core 5.1.0, see INSTALLATIONS_PLAN) with three
> examples, and Blend's `over` mode. Not pushed; release waits on the maintainer's word.
>
> **Status (2026-12-05):** 1.12.0 (desktop updates, DMX Out + DMX Fixture) and 1.13.0 (kiosk mode,
> remembered devices, the soak test, the Projection Mapping category) shipped on the maintainer's
> "ship it". 1.14.0 bundled CLASP is set aside ("don't worry about clasp bundling for the moment";
> spike in `plans/CLASP_BUNDLE_SPIKE_2026-12-04.md`). Next: the Live2D avatar, with Cubism Core
> self-hosted (his word: "its fine if we host that live2d file"), then "After 1.11.0".
>
> **Status (2026-12-04, night):** 1.11.0 shipped on web and desktop (the first desktop release since
> 1.5.0). Decisions 32–39 taken; order in `INSTALLATIONS_PLAN_2026-12.md`. 1.12.0 (desktop updates,
> DMX Out + DMX Fixture, Character Chat items) is built, reviewed and fixed on local `release-1.12.0`,
> waiting on the maintainer's word. Next: 1.13.0 kiosk + K1, then 1.14.0 bundled CLASP.
>
> **Status (2026-12-03, end):** decisions 28–31 taken (credentials may be included in your own exports;
> framing allowed; runtime code pinned by SHA-256, not self-hosted; large files split per
> `REFACTOR_PLAN_2026-12.md`). Work order: `NEXT_STEPS_2026-12-03.md`. Fresh session: `handoff/NEXT_SESSION_KICKOFF.md`.
>
> **Status (2026-12-03, night):** full sweep (`AUDIT_2026-12-03_full-sweep.md`): a high security fix
> (imported flows re-enabling their own code), engine Stop/hang fixes, persistence and import
> hardening, connection fixes, −4,500 lines of dead code, all on `post-1.10.0`. Next release opens with
> fresh ids for re-imported nodes (audit #16), then the monolith splits, one per change.
>
> **Status (2026-12-03, later):** **current status of every plan and parity: `STATUS_2026-12-03.md`**
> (this file's §2 tables below are as of 2026-12-01). Third audit pass: CLASP links dropping in the
> Connections panel fixed too (f68a3cd). Next without a decision: 7.7 Character and `speech-actions`,
> then 5.9 Depth to 3D; new for the maintainer: DMX over Web Serial (STATUS §2).
>
> **Status (2026-12-03):** second pass on 1.10.0 (`AUDIT_2026-12-02_1.10.0.md` #9–15): three live bugs
> fixed on `post-1.10.0` (Space/Enter in code editors in Chrome, dropped links staying "connected",
> MQTT connects to a dead broker never settling) plus two small MQTT fixes from the cold review.
> `post-1.10.0` is ready to ship as 1.10.1 on the maintainer's word. Dependabot #18 replaces #16.
>
> **Status (2026-12-02, evening):** 1.10.0 shipped (1341ace, tag v1.10.0: the planned 1.10–1.13 and
> Vite 8 in one release). Audited after release (`AUDIT_2026-12-02_1.10.0.md`): no desktop release since
> v1.5.0 (macOS notarization, §3 #10); local `post-1.10.0` has Dependabot #16's set with the MediaPipe pin,
> Pinia 4 and `@lucide/vue` (maintenance track). Next releases number from 1.11.
>
> **Status (2026-12-02, 14:48, "do whatever you think is best"):** 7.4 done on SlimSAM, no FastSAM
> (989ac40); connection edits live, R5, R7; third 1.12 review fixed (cd0cea7). G1 (WGSL only) is on local
> `release-1.13`; Vite 8 rebased as `toolchain-vite8-1.12`. Decisions in §6 rows 23–27. 1.12 waits on the
> word; next autonomous: a cold review of 1.13.
>
> **Status (2026-12-02, 05:14):** second cold review of 1.12 fixed. 1.12 waits on the maintainer's word;
> every open item now needs a maintainer decision (HANDOFF, 2026-12-02 05:14).
>
> **Status (2026-12-02, 04:52):** WebMCP phase 4 done as planned (2785c63): attribution glow, Show,
> undo 100 in agent sessions. Next: a cold review of what 1.12 gained since its review (5ee1f4e..). Then
> everything left waits on the maintainer (see HANDOFF's list).
>
> **Status (2026-12-02, 04:43):** subflow phase 6 done (0e887fd): each Subflow node has its own values
> for Number/Text/On-off inputs. Subflows are complete except presets/scenes of those (maintainer's call).
> Next: WebMCP phase 4.
>
> **Status (2026-12-02, 04:27):** subflow reuse from the palette with thumbnails (cb2b1a7;
> navigation had shipped in 1.9.0) and Filter/SVF response curves (June's list now closed). Next:
> subflow phase 6, instance parameters.
>
> **Status (2026-12-02, 04:16):** Phase 5 leftovers and D5 closed (45dc2f7): 3D colour ports, LFO
> Phase, Gain's unit stated. Only Filter/SVF's response curve is left of June's list. Next: subflow
> phase 3 (navigation, previews).
>
> **Status (2026-12-02, 04:01):** G1 spike done on local `spike-g1` (2dc555e): Route A works, 1M
> particles at 60 fps on an M1; the texture bridge is crossable. Shipping it is the maintainer's call.
>
> **Status (2026-12-02, 03:43):** 7.9 finished (d63b3cf); 1.12 cold review fixed (5ee1f4e). 1.12 waits
> on the maintainer's word (and 7.4's licence call). Next: the G1 spike.
>
> **Status (2026-12-02, 03:04):** 7.2 Split Stems (d911e16) and 7.3 Audio to MIDI (0e9a640) done, 391 nodes.
> Next: the endpoint in Image Captioning / Vision-Language (rest of 7.9), then the 1.12 cold review.
> 7.4 FastSAM waits on the maintainer (AGPL upstream).
>
> **Status (2026-12-02, 02:47):** 7.9 LLM engines done (fc99eb9): Chrome's built-in model and the AI
> Endpoint connection (your own server; Janus-Pro 7B, Gemma 4 E4B, Qwen 3.5 9B). Next 7.2, 7.3.
>
> **Status (2026-12-02, 02:11):** hackbuild's new releases taken in (f2d5899); E1 (722d8b7) and P1
> (ce9df5b) done. Next: 7.9, 7.2, 7.3, 7.4 (FastSAM is AGPL upstream: the maintainer's call).
>
> **Status (2026-12-02, 01:12):** U1 (95ae4ec) and U2 (91a4b44) done. Next E1, P1, then Phase 7's rest.
>
> **Status (2026-12-02, later still):** self-audit of 1.12 fixed (a225871,
> `AUDIT_2026-12-02_1.12.md`); the comparison review added E1, P1, G1, K1. Now U1, U2, then E1, P1.
>
> **Status (2026-12-02, late):** S1 sample library (d682dbb) and M1 new models with Text to Image
> (becb0da; also 7.1) done, 389 nodes. Next U1, U2, then the rest of Phase 7 (7.4, 7.2, 7.3, 7.9).
>
> **Status (2026-12-02, later):** 7.5 voices done: Speech to Text's Voice mode (Silero VAD,
> barge-in, Moonshine; 42dcad6) and Kokoro in Text to Speech, opt in from a pinned CDN build (75c622a;
> the maintainer's call). The maintainer added S1 (sample library), U1 (node UI/UX pass) and U2
> (Workstation UI) to 1.12, below.
>
> **Status (2026-12-02, 1.12 started):** the cold review of 1.11 is done and its findings fixed
> (`AUDIT_2026-12-02_1.11.md`). Local `release-1.12` (on `release-1.11`): **7.6 LLM → JSON** done
> (40da884; 388 nodes). Next in 1.12's order: 7.5 voices (Kokoro TTS, Moonshine STT), 7.1, 7.4, 7.2,
> 7.3, 7.9. Shipping 1.10 and 1.11 waits on the maintainer's word.
>
> **Status (2026-12-01, 1.9.0 shipped):** **1.9.0 released** (PR #15 squash-merged as a5669e7, tag
> `v1.9.0`, live on latch.design). `release-1.10` (local, rebased onto main): Timeline and its fixes,
> the standalone player (cold-reviewed), Start-here steps, Duck; ready for Prepare on the
> maintainer's word, with `toolchain-vite8` (one commit on top) fast-forwarded in. Next: 1.11
> characters on `release-1.11`: 6.1 Avatar + the Characters category (9a917b4), 6.3 Alive (69ccd6b),
> 6.4 Lip Sync (c073920), 6.5 Look At + Reach (e0fdd67), 6.2 Face → Avatar (b6207a5), 6.8 examples
> (f80d698; Mirror Me face-only until 6.7); audit fixes 17d122e, 3b63253; GLB/FBX avatars on the
> normalized skeleton (2483c3c); 6.6 Motion (f97c7e2); 6.7 spike → our own solver, Body → Avatar. 386
> nodes. Phase 6 built; next: the cold review of 1.11. Proposed: Speech Actions (`act`), Live2D.
>
> **Status (2026-12-01, after 1.9.0's PR):** 1.9.0 is PR #15 (green), waiting for the maintainer to
> listen to the Workstation. Local `release-1.10`: Timeline (8.2) and its audit fixes, the curve and
> gradient controls in the Properties panel, and the **standalone player** (1.9.0 item 2, decisions
> 8′/8″). Local `toolchain-vite8` (from release-1.10): Vite 8, vitest 5, happy-dom 21. Left from the
> plan: kiosk mode (decision 9, needs the maintainer), 1.11 characters (pose-solver spike first),
> 1.12 AI, the rest of the toolchain (pinia/router/`@lucide/vue`, TS 6), Electron auto-update.
>
> **Status (2026-12-01, latest):** **1.8.1 is PR #14** (all checks green; not merged: merging
> deploys latch.design and the `v1.8.1` tag starts the desktop builds, both on the maintainer's word).
> Branch `release-1.9` (local): 1.8.0 item 6's small fixes (cadbe72, c4f0ff8, e5a7946); the other
> plan docs checked (§2.4); **1.9.0 item 1: subflows run** (569a2cd, expansion per
> SUBFLOW_RUNTIME §4–5, last hand-wired lifecycle deleted; 46fc4b3 export with subflows; 976f990
> breadcrumb navigation); Ramp and Edge (51bdbcd, June Phase 5). Waiting on the maintainer: the
> Replicator's behaviour (no design yet), decision 8 (player), merging #14. Since: cold review fixed
> (61032bd), audio modulation inputs, Lathe/Line/Heightfield 3D (5.6 less Text 3D), ESLint 10, and
> 1.10.0's 5.3 camera modes, 5.4 clips, 5.5 formats, 5.7 Pick 3D, 5.8 particles, 8.4 projection mapping.
> Left in 1.10.0: Text 3D (font licence). Also done on request: Workstation tracks (+ workbench strip controls), Envelope Editor rework. 8.3
> record motion done (after MIDI learn, as planned). 8.2 Timeline done on `release-1.10`.
>
> **Status (2026-12-01, 1.8.1):** branch `release-1.8.1` (local, not pushed): the 1.8.0 audit's items
> 4–8 fixed (efb6d56, f94a30b, 211a2c7, 6f1e4f5, 1ea0afe; item 9, monaco's DOMPurify, stays open),
> **2.4 is complete**: MIDI learn + key mapping + Mappings panel (425eced), MIDI File Player and
> Recorder (a4b09eb). 361 nodes. Cold review fixed (cf6abc4, `AUDIT_2026-12-01_1.8.1.md`). Next: ship
> 1.8.1 on the maintainer's word, then 1.9.0 (asks first).
>
> **Status (2026-12-01, earlier):** **1.8.0 released** (PR #13, tag `v1.8.0`); audit in
> `AUDIT_2026-12-01_1.8.0.md` (items 4–8 open for 1.8.x). Next: those, then MIDI learn (2.4 part 3).
>
> **Status (2026-12-01, later):** issue #1 answered and closed (maintainer's request). `release-1.8`
> adds: Schedule (2.5, f635692), port `when` (ce2a129), MIDI service + MIDI In/Out rebuilt (2.4
> part 1, 11a1060), MIDI Clock (2.4 part 2, 56cd577). Left in 2.4: MIDI learn / key mapping with a
> Mappings panel (part 3), MIDI file player and recorder (part 4). `hotfix-1.7.2` and the macOS
> notarization (Apple agreement) still wait on the maintainer.
>
> **Status (2026-12-01):** **1.7.1 shipped** (d244c79, tag `v1.7.1`, live on latch.design); its
> macOS desktop build failed on Apple notarization (expired developer agreement: the maintainer's to
> accept; see `AUDIT_2026-11-30_1.7.1.md`). The 1.7.1 audit's fixes are on `release-1.8`; the
> data-loss ones are also on `hotfix-1.7.2` (local, gates green), waiting for the go. 1.8.0 so far:
> per-node migration wired (6b36b38), CONDUYT Board at data version 2 (c6dd411), cross-tab sync
> (fe7602c). Next: 2.5 Scheduler, then 2.4 MIDI.
>
> **Earlier status (2026-11-30, later):** the maintainer approved the plan ("do whatever you think is
> best"); the decisions taken on that are in §6. **1.7.1 is built on `post-1.7`** (version bumped,
> CHANGELOG titled, all gates green) and waits only for the maintainer's word to push, merge (which
> deploys latch.design) and tag. Drafts for the issue #1 reply and the CONDUYT upstream note are in
> `docs/agents/handoff/DRAFTS_2026-11-30.md`. Next: 1.8.0, starting with per-node migration.

---

## 1. Review: what is done, verified

### 1.1 Gates (run 2026-11-30 on `post-1.7`)

| Gate | Result |
|---|---|
| `npm run typecheck` (vue-tsc + `tsconfig.main.json`) | clean |
| `npm run test:unit` | 343 files, **3961 passed**, 11 todo, 0 failed |
| lint (`eslint .`, the `lint:check` form, so nothing was rewritten) | 0 errors, 47 warnings |

### 1.2 Browser spot-checks (Claude in Chrome tab)

- **latch.design (1.7.0):** boots; palette has CONDUYT (12) and FFmpeg (3). No essentials yet, as
  expected (they are unreleased).
- **Dev build (`post-1.7`):** Inputs lists Trigger, Audio Input, Knob, Webcam first, tinted and
  starred. **Firefly Bokeh** (Render 3D effects) runs at 61 fps with a lit output and no console
  errors. **A Day Goes By** (Environment, sky) runs at 61 fps, a pale midday sky with the objects lit
  and reflected. Stop works. Both test flows were deleted from the store and IndexedDB afterwards.
- Not checked (needs hardware): every CONDUYT node on a real board.

### 1.3 Release state found

- **Desktop users are on 1.5.0.** Desktop builds run only on a pushed `v*` tag
  (`.github/workflows/release.yml:3-5`); tags stop at `v1.5.0` and the last GitHub release is
  v1.5.0 (2026-11-26). 1.6.0 and 1.7.0 shipped to the web only. Signing for macOS is in place
  (`release.yml:52-69`).
- Local `main` is stale (points at 1.5.0, 1249565); `origin/main` is d8248a5. Harmless, but
  `git log main..post-1.7` shows 5 commits, not 3.
- `docs/agents/HANDOFF.md` is 572 KB / 7,234 lines; the Nov-23 audit already asked to archive the
  pre-November entries.

### 1.4 What the 1.7.0 audit missed in the 1.6.0 / 1.7.0 diffs

1.6.0 (4efe1eb) is 446 files and +58,880 lines; only its Phase 3–4.1 part had been audited
(`AUDIT_2026-11-30_PHASE3-4.1.md`). The unaudited slices (Electron main/preload changes, presets and
scenes import, file and store nodes, FFmpeg loading, output windows and recording, Stream Deck) were
reviewed cold for this plan (one reviewer, no conclusions handed to it). Its findings, each with my
check:

| # | Sev | Finding | Checked |
|---|---|---|---|
| R1 | **High (security)** | **Scenes and presets can carry Expression code past the import trust prompt and re-enable it.** `isPresettable` (`utils/presets.ts:27-29`) drops only `type: 'code'` controls, but Expression's source is `type: 'text'` (`registry/code/expression/node.ts:24`). A scene recall writes it through `flows.updateNodeData` (`stores/presets.ts:159-160`), which deletes `_codeDisabled` whenever a code node's code key changes (`stores/flows.ts:613-621`). A file with a harmless Expression, a scene holding other JS, and a Scene Morph whose `recall` fires on Play runs that JS even when the person chose "open with code disabled". The trust prompt previews only the stored source (`flowTrust.ts:101`). | **confirmed** by reading the full path |
| R2 | Medium | Stop during FFmpeg's first download leaks an ffmpeg instance (worker + WASM) and still runs the cancelled job (`services/media/ffmpeg.ts:88-93,183,217-221`). | plausible, not re-traced |
| R3 | Medium | FFmpeg core loads from jsdelivr pinned by version but with no hash check (`ffmpeg.ts:14,44-48,109-112`); it runs in a worker on LATCH's origin. Fix: pin SHA-256 of both files. | confirmed no integrity check |
| R4 | (design) | Switching flow tabs while playing GCs the previous flow's nodes: output windows close, recordings stop (and save), FFmpeg jobs cancel (`ExecutionEngine.updateGraph:349-365`). | **verified, not a bug as such:** the engine runs only the active flow (`useExecutionEngine.ts` syncs `activeFlow` on every change), so a tab switch while playing swaps the running graph and releases the old flow like a Stop. Keeping its resources without running it would hang notes and leave cameras on. Whether several flows should play at once is a design question (§5). |
| R5 | Low | PNG-sequence zip can peak near 3 GB at the 1 GB frame cap (`capture/pngSequence.ts:48-53,82`). | estimate |
| R6 | Low | ✅ Stream Deck keys can stay lit after Stop/delete (blanked on Stop since the deck rework); presses queued while stopped fire on next Play (fixed 2026-12-06: a run's first frame drops them). | a real deck check |
| R7 | Low | Store's per-flow scope keys on the flow id, not the per-session token, so values outlive a deleted flow and pass to a re-import with that id (`services/data/store.ts:37-39`). | plausible |

Checked clean by the reviewer: Electron IPC sender checks (`handleTrusted`), the output-window popup
allow-list, screen-capture and HID choosers, `fileSystem` permission (files only), `power:keepAwake`,
file access tokens, Catch Errors, recorders, output surfaces. 1.7.0's own diff was covered by the
1.7.0 audit and nothing new turned up in its spot-checks.

---

## 2. Status of every older roadmap item (checked in the code)

> As of 2026-12-01. Current status: `STATUS_2026-12-03.md`.

### 2.1 MASTER_PLAN (README) Phase 10 "Polish & Export" and Phase 11 "Distribution"

| Item | Status | Evidence |
|---|---|---|
| Mobile responsive UI | **partial** | panels become overlay drawers below a breakpoint (`App.vue:88-94,202-204,285`, `ui.isMobile`); the canvas editor isn't designed for phones |
| Touch gestures | **partial** | Mouse & Touch node, touch-safe wire drop, output touch (iMouse); no pinch/long-press editing design |
| Dark/light theme | done | `assets/styles/tokens.css` |
| Accessibility | done (ongoing) | keyboard wiring (`composables/useCanvasKeyboard.ts:21-36`), focus rings (1.3.0), a11y audits |
| Flow export/import | done | `.latch` v2 (`services/fileFormat.ts`), Flows library (1.4.3), import trust prompt (1.3.0) |
| Standalone runtime export | done on `release-1.10` (2026-12-01) | the player at `/play#…` (`src/renderer/player/`, `services/player/`), per decision 8′/8″ |
| Example flows library | done | `data/flow-snippets-gallery.ts`, grouped examples (1.5.0) |
| Tutorial system | cheap form done on `release-1.10` (decision 14) | "Start here" examples carry `steps`, shown in a card on the canvas (`components/canvas/SnippetSteps.vue`); no guided tour |
| User documentation | done | `docs/nodes/` (generated), `docs/LLM_REFERENCE.md`, llms.txt |
| Landing page | done | latch.design |
| CI multi-platform builds | done | `release.yml` matrix, macOS signed |
| **Electron auto-update** | **missing** | no `autoUpdater` / `update-electron-app` in `src/` or `package.json` |
| **NPM embeddable editor** | **missing** | `package.json` `"private": true`, no library build |
| Landing site, community, contributor docs, alpha/beta/v1.0 | done | |

### 2.2 ROADMAP_2026-06-28 phases 2–9

| Phase | Status | Evidence / what's left |
|---|---|---|
| 0 Foundations | done (one gap) | per-node `migrate()` plumbing exists (`fileFormat.ts:666+`) but **is not wired** (below) |
| 1 De-monolith, leak class | done | only `subflow` still hand-wired (`ExecutionEngine.ts`), by design until subflows are rebuilt |
| 2 Register-once subsystems | done | `services/connections/defineProtocol.ts`, `protocolRegistry.ts`; `runModelInference` in AI nodes; trust tier + import trust prompt |
| 3 Control system + declarative UI | done | `components/controls/NodeView.vue`, one `when`; `visibleWhen`/`showWhen` remain only as legacy reads in `BaseNode.vue` / `useControlHelpers.ts`. Bespoke SFC → `ui` migration: optional, deferred |
| 4 Canvas, onboarding, a11y | mostly done | keyboard wiring, wire-drop suggestions (`canvas/WireSuggestionPopover.vue`), shift-drag selection (`EditorView.vue:1138`), example starters. **Left:** on-wire value preview / freeze-frame debugging (only the Monitor node shows values) |
| 5 Modulation gap | mostly done | image-fx ports, `atan2`/`min`/`max`, feedback + frame delay (1.6), LFO `phase`/`reset` (`lfo/node.ts:18,25`), `blur.passes` (wired earlier), Ramp + Edge (`release-1.9`, 51bdbcd), audio mix/feedback/Q/ratio inputs (1.9.0), sidechain as the Duck node (`release-1.10`). **Left:** gain unit unification (changes saved values: needs a migrate per node and a choice of unit) |
| 6 Per-node co-location | done | 100% co-located, `npm run new-node` scaffold |
| 7 Subflow rebuild | ✅ done (checked 2026-12-08) | runtime in 1.9 (569a2cd), palette reuse (cb2b1a7), instance parameters (0e887fd), presets/scenes and agent tools (1.18.0); see §2.4 |
| 8 Live/VJ + installation | **mostly done** (checked 2026-12-08) | also done since: control binding / learn (`stores/bindings.ts`, `ControlBindMenu.vue`), MIDI clock (`services/midi/clock.ts`, `midi-clock`), kiosk mode (`services/kiosk`), Schedule (`timing/schedule`), Timeline (`timing/timeline`). **Left:** a global transport/BPM (no store for it), headless replay and soak tests (runtime track, `RUNTIME_TARGETS_2026-12.md`) |
| 9 Multiplayer | not started | deferred; planned in `DEFERRED_WORK_2026-12.md` (shared runtime with runtime R5) |

Jul-23 / Nov-23 audit leftovers, re-checked:

| Item | Status |
|---|---|
| Nov-23 §2 security (trust prompt, Electron bridge, sandbox, MediaPipe pin) | **closed** in 1.3.0 |
| Nov-23 §4 focus rings, envelope sustain, material-3d per frame, held-trigger storms | **closed** in 1.3.0 |
| Nov-23 §7 CI: Node 24, gh-pages jobs, `lint:check` | closed (`ci.yml:19`, `package.json:24`); Dependabot added since (`.github/dependabot.yml`) |
| Nov-23 §6 toolchain | ESLint 10 flat config, Vite 8 + vitest 5 + happy-dom 21 + electron-vite 6 (shipped in 1.10.0); Pinia 4, `@lucide/vue`, Monaco 0.58 (`post-1.10.0`); vue-router 5, TypeScript 6, vue-tsc 3 (`package.json`, checked 2026-12-08). TS 7 waits on vue-tsc |
| Jul-23 D1 ~45 stateless nodes not `pure` | held (decision 11); revisit with runtime R0, which can prove purity (`DEFERRED_WORK_2026-12.md`) |
| Jul-23 D2 image-fx texture per frame | closed (cached, `registry/visual/shared.ts:71,444`) |
| Jul-23 D5 audio params pushed every frame | ✅ 45dc2f7 (the last three writes; a test guards it) |
| Jul-23 D6–D8 BLE dispose order, refcount, masked drops | D7 closed (`BleAdapter.ts:354`); D6/D8 unverified, need hardware |
| Jul-23 D9 CLASP subscribers | closed (`executors/clasp.ts:136-141`) |
| Jul-23 D12 label rename bypasses undo | ✅ found fixed 2026-12-02 (`withHistory`; §3 #11) |
| Jul-23 D-test-4 no end-to-end subflow test | closed with the subflow runtime (1.9) |
| HANDOFF.md archive | ✅ June–July (e5a7946), November (`post-1.10.0`): `archive/HANDOFF_2026-*.md` |

### 2.3 NODE_PARITY_PLAN_2026-11 (§11)

Done: E0–E14, Phase 1, 2.1–2.3, Phase 3, Phase 4 (less 4.6, skipped by the maintainer), 4.8's
Convert/Trim/Probe/GIF, 5.1, 5.2, the CONDUYT category. Open:

| Item | Size | Note |
|---|---|---|
| 2.4 MIDI (messages, output, clock, file player/recorder, learn + key mapping) | M–L | ✅ built (`midi-output`, `midi-clock`, `midi-file-player`, `midi-file-recorder`, control binding) |
| 2.5 Scheduler (`schedule`) | S | ✅ built (`timing/schedule`) |
| 4.8 later FFmpeg nodes (extract audio/frames, frames-to-video, raw command) | S each | ✅ Extract Frames and Frames to Video (1.18.0); no raw command node, left out on purpose (HANDOFF 2026-12-07, evening) |
| 5.3 camera modes, 5.4 clips, 5.5 formats, 5.6 geometry, 5.7 picking | S–M each | ✅ built (`camera-3d`, `clip-player`, `pick-3d`, …; per-node migrate wired since 1.8.0) |
| 5.8 particles, 5.9 depth to 3D, 5.10 splats, 5.11 physics, 5.12 WebXR | M–L | done (5.11: c5270c6b; 5.12: ff5fa517, needs a headset check) |
| Phase 6 characters (6.1–6.8) | ~2–3 wk | ✅ built (`registry/characters/`, 1.11+) |
| Phase 7 AI (7.1–7.10) | ~3 wk | ✅ built in 1.12; 7.8 Agent node and 7.10 EEG Classify built 2026-12-08, shipped in 1.19.0 (0ef75886, d6504c04; 46efa60e; review fixes 9ec581b9) |
| Phase 8 platform: subflows + replicator, timeline, record motion, projection mapping, CLASP control, desktop bridge, Syphon | L each | ✅ subflows, replicator, timeline, projection (`registry/projection/`); 8.5/8.6 fold into the runtime track (`DEFERRED_WORK_2026-12.md`) |

### 2.4 The other plan docs (checked against the code 2026-12-01)

Several headers are stale ("awaiting sign-off", "not started") for work that shipped. Real status:

| Plan | Status | Left that still matters |
|---|---|---|
| AI_MODELS_PLAN_2026-11 | done (0, 1, 2a, 3, 4, weights cache) | optional: 2b MediaPipe worker (only if profiling says so), wllama, Prompt API, neural speech |
| AI_WEB_WORKERS_PLAN, OPENCV_WORKER_MIGRATION, VISION_NODES_PLAN | done | — |
| BELLOWSJS_EVALUATION | mostly done | no standalone offline-render node (only inside Workstation), no script node |
| BLE_DEVICE_MANAGER | done (header stale) | hardware checks |
| CONNECTION_HANDLE_IMPL, MODEL_REGISTRY_IMPL, DECLARATIVE_UI_NODEVIEW, EXTENSIBILITY_ARCHITECTURE, FILE_FORMAT_SPEC | done | `fileFormat.ts` header still says "wiring is a later step" |
| EDITOR_COMPONENTIZATION | superseded by per-node co-location | — |
| MODERNIZATION_PLAN_2026 | partly | dirty mode deleted in W6 (1.14); WebGPU used for compute (G1) but no WebGPU/TSL renderer in production |
| NODE_CONSOLIDATION_PLAN | obsolete | parity work keeps explicit nodes |
| PHASE_0_FOUNDATION, POLISH_IMPROVEMENT_PLAN, UI_REDESIGN_PLAN, UX_ANALYSIS | done / historical | — |
| POLICIES | partly | no a11y lint gate; no published durability/governance statement (§3) |
| POLISH_AND_ARCHITECTURE | mostly | Stream 2: canvas toolbar (select/pan tools), trackpad pan, zoom buttons; Stream 5 = subflows |
| SECURITY_MODEL, SECURITY_MODEL_IMPL | done for what can be built | community-node worker sandbox waits for a way to distribute community nodes |
| SUBFLOW_REBUILD_SPEC, SUBFLOW_RUNTIME_2026-11 | runtime done (`release-1.9`, 569a2cd): phases 1, 2, 5; navigation (phase 3) shipped in 1.9.0; palette reuse + thumbnails (phase 4, cb2b1a7) | ✅ phase 6 instance parameters (0e887fd); presets/scenes for them wait on the maintainer (import guard) |
| WEBMCP_PLAN | phases 0–2 done, 3 dropped | phase 4: highlight agent changes, flow-dependent tools, end-to-end `capture_output` on Electron |

---

## 3. Known bugs and debts, ranked

Ranking rule (maintainer's): data loss and broken shipped features first; then what blocks other
work; then what the audience uses most; then breadth.

| # | Item | Kind | Size | Where |
|---|---|---|---|---|
| 0 | ✅ 1.7.1 (515578f). **Scenes/presets smuggle Expression code past the import trust prompt** (R1). Fix: `isPresettable` / `safeSceneRow` drop the code key of every type in `CODE_NODE_TYPES`, plus a test that a scene can't change an Expression's source or clear `_codeDisabled`. | security | S | `utils/presets.ts:27` |
| 1 | ✅ 1.7.1 (0624396, dirty-only Save) + 1.8.0 (fe7602c, BroadcastChannel sync; no tombstones needed: a deleted flow comes back only from a tab that had unsaved edits to it, and that tab says so). **Two tabs lose deletes and can overwrite edits.** No cross-tab coordination; `saveAllFlows` (`composables/usePersistence.ts:207`, called on Save and after every import via `useFlowLibrary.ts:30`) writes every in-memory flow, so a stale tab resurrects deleted flows and can overwrite newer edits. | data loss | M | persistence |
| 2 | ✅ 1.8.0 (6b36b38). **Per-node migration unwired.** Saves stamp `version: 1` (`stores/flows.ts:115`), the load resolver returns `{ version: 1 }` for every type (`:185`), IndexedDB restore never migrates. Any node whose data shape changes silently breaks old flows (bit 1.7.0). Blocks 5.3, 5.5 and any control rename. | latent data loss, blocker | M | `stores/flows.ts`, `usePersistence.ts`, `fileFormat.ts` |
| 3 | **CONDUYT Board legacy pins (1.7.0 regression).** Fixed on `post-1.7` (e8b57dd), unreleased. | broken shipped | done | `utils/legacyNodeData.ts` |
| 4 | ✅ 1.7.1 (97628d0). **CONDUYT DHT and Encoder decode from the wrong offset** (SDK vs firmware). Encoder 256× too large, DHT garbage; stepper Arrived only fires for module 0. | broken shipped | S | `services/hardware/conduyt.ts`, audit item 3 |
| 5 | ✅ 1.7.1 (97628d0). **CONDUYT Analog/Digital In swallow errors; `A0` maps to pin 0** (Analog In's default reads 0 forever on an Uno). Errors now reach the node and name the board's analog pins; **A0 is not remapped** (HELLO can't tell which pin it is; every rule tried reads the wrong pin on some board, see the CONDUYT note). Analog In's default stays `A0` because defaults aren't saved in flows: changing it waits for #2. | broken shipped | S | `conduyt.ts` |
| 6 | ✅ 1.7.1 (97628d0). **CONDUYT Stop can drop hardware cleanup** (fixed 50 ms wait then close). Motors can keep running. | broken shipped, safety | S | `conduyt.ts` close path |
| 7 | ✅ `release-1.9` (569a2cd). **Subflows are creatable but never run**, and instances have no ports. | broken shipped | L | `SUBFLOW_RUNTIME_2026-11.md` |
| 8 | ✅ 1.7.1 (97628d0; Datastream now also keeps the values the firmware pushes). CONDUYT NeoPixel brightness wipes colours; Datastream Read fails on firmware 1.0.0 with Read on by default (`conduyt-datastream/node.ts:27`); legacy poll survives Built-in pins off. | broken shipped (minor) | XS each | audit items 6–8 |
| 9 | ✅ 1.7.1 (6352c82). Render 3D rebuilds its effect chain on camera near/far drags (`services/visual/postfx.ts:114`). | perf | XS | audit item 9 |
| 10 | ✅ (v1.11.0 notarized and published; every release since ships desktop assets, 1.18.0 has 9). Desktop app stuck at 1.5.0. Tags are regular again (v1.7.1 … v1.10.0), but Create Release needs all four builds and macOS notarization fails (Apple's agreement), so no release is published. Fix: the maintainer accepts the agreement and re-runs the failed jobs (AUDIT_2026-12-02_1.10.0 #1). | distribution | XS (maintainer) | `release.yml` |
| 11 | ✅ (found fixed 2026-12-02: `withHistory`). Label rename bypasses undo. | UX | XS | `PropertiesPanel.vue:254` |
| 12 | ✅ mostly (ESLint 10, Vite 8, Pinia 4, `@lucide/vue`; vue-router 5 on local `toolchain-router5`). TypeScript 6.0 + vue-tsc 3.4 done 2026-12-05 (TS 7 can't host vue-tsc yet). | maintenance | M each | `package.json` |
| 13 | ✅ 1.7.1 (91b3387; pins checked against the live download in Chrome). FFmpeg: leak on Stop during first download (R2), no hash pin on the core (R3). | leak, supply chain | S | `services/media/ffmpeg.ts` |
| 14 | Tab switch while playing releases the previous flow (R4): by design today; see §5 "several flows playing". | design | — | `ExecutionEngine.ts:349-365` |
| 15 | ✅ Stream Deck keys lit after Stop (R6, 2026-12-06), Store scope key (R7, f865908), PNG zip memory (R5, c8d7c65a). | minor | XS–S each | see §1.4 |

---

## 4. The plan: releases

### 1.7.1: hotfix and safety (~3 days) — shipped

Built on `post-1.7`: 515578f (scenes/presets), 0624396 (Save writes only changed flows), 91b3387
(FFmpeg), 6352c82 (Render 3D key), 97628d0 (CONDUYT), plus the earlier Board legacy pins and palette
essentials. Shipping = push `post-1.7`, PR "Release 1.7.1", squash-merge (deploys latch.design),
then tag `v1.7.1` so the desktop app builds. **Hand tests owed** (no board here): Encoder count,
DHT reading, Stepper Arrived, Analog In on an Uno with `A0` (expect the pin message) and `14`, Stop
with a moving stepper and a lit strip, NeoPixel brightness 0 → up, Datastream on firmware that
publishes a value.

The original scope, for reference:

Already on `post-1.7`: Board legacy pins (#3), palette essentials. Add, all LATCH-side (no CONDUYT
repo change):

- **Security first (#0):** scenes and presets can't hold or write any code node's code key. Fixes
  the plan's own stated rule (parity plan 2.3: "presets and scenes never hold or write code"), so no
  new security design is needed.
- FFmpeg hash pin and cancel-during-load leak (#13), and the tab-switch GC (#14) if it stays S.
- CONDUYT #4 (DHT/Encoder via `d.module(...).cmd(0x02)`, decode from offset 1; stepper Arrived by
  module id), #5 (map `A<n>` through the HELLO capabilities, surface read/mode errors), #6 (drain the
  queue with a timeout before close), #8 (resend pixels after brightness; Datastream Read off by
  default with an explaining error; remove the legacy watch), #9 (drop near/far from the key).
- **Two-tab fix, first half (#1):** `saveAllFlows` writes only flows this tab changed (dirty set),
  so a stale tab can no longer overwrite or resurrect. S.
- Release: merge, then tag `v1.7.1` so desktop users get a build (decision 2).

### 1.8.0: trust the file, live control (~3 weeks)

1. **Per-node migration wired (#2), M.** Save each spec's `version`; inject a `{version, migrate}`
   resolver from `nodeSpecs` into `docToFlowState` (no registry import into the flows store); version
   marker in IndexedDB node data; unstamped nodes treated as version 1. Golden fixture tests per load
   path. First thing in the release: everything after it may change node data.
2. **Two-tab fix, second half (#1), S–M:** a `BroadcastChannel` that announces saves and deletes,
   with tombstones so a delete in one tab removes the flow in the others (decision 5).
3. **2.5 Scheduler, S.** Installations use it daily; it is small and its deps are in place.
4. **2.4 MIDI, M–L,** in two steps: (a) Messages select on MIDI In/Out, MIDI Clock (send scheduled
   ahead, follow), learn and key mapping with a Mappings panel; (b) MIDI file player and recorder
   (bellows `parseMidi`/`writeMidi`). Ships (a) in 1.8.0, (b) in 1.8.x if it runs long (decision 7).
5. Global transport/BPM (June Phase 8): fold into MIDI Clock's design so the Metronome, Clock and
   Workstation share one tempo. M. Optional for 1.8.0.
6. Small fixes: label undo (#11), Dependabot config (XS), archive HANDOFF before November (XS).

### 1.9.0: subflows and the standalone player (~3–4 weeks)

1. **Subflow runtime (#7), L,** exactly per `SUBFLOW_RUNTIME_2026-11.md` §4–5 (`engine/expandGraph.ts`,
   pass-through boundary nodes, real instance definition, golden tests first). Then delete the last
   hand-wired lifecycle. Then **Replicator** (8.1), M.
2. **Standalone player export (Phase 10 leftover), M–L:** export a flow as a self-contained web
   page (and a `latch.design/play` route) that runs it without the editor: Main Output fullscreen
   plus the Control Panel. This is what installation artists and people sharing work ask for most,
   and it is the honest form of "web embed". Security-relevant: code nodes in a shared player follow
   the import trust rules; needs decision 8 before building.
3. **Kiosk mode** for the desktop app (autostart a flow, fullscreen, restart on crash), M. Needs
   Electron changes beyond any current plan, so it waits for decision 9.

### 1.10.0: 3D for creative coders (~2 weeks)

5.3 camera modes, 5.4 clips, 5.5 formats (now safe with migration), 5.6 Line/Text/Lathe/Heightfield,
5.7 Pick 3D, then 5.8 particles. Projection mapping (8.4: corner pin, mesh warp, edge blend in output
windows), M–L, belongs here too: it is the VJ/installation feature with the most reach.

### 1.11.0: characters (~2–3 weeks)

Parity Phase 6 as written (6.1–6.8), after the pose-solver spike. Needs decision 6.

### 1.12.0: AI (~3 weeks)

7.9 now includes **your own endpoint for the bigger models** (hackbuild vision 0.3.0's `endpointVlm` and
`ENDPOINT_RECORDS`): Janus-Pro 7B (llama-server with its vision projector; reading only, no drawing),
Gemma 4 E4B and Qwen 3.5 9B (Ollama), for Image Captioning / Vision-Language and LLM, the key in browser
storage, never in flows (the maintainer asked for Janus-Pro 7B, 2026-12-02).

Parity Phase 7, ordered by audience: 7.5 voices (recordable TTS, better STT), 7.6 LLM → JSON (done, 40da884),
7.1 text to image, 7.4 segment everything, 7.2 stems, 7.3 audio to MIDI, 7.9 more chat backends.

### Added by the maintainer, 2026-12-02 (1.12)

**S1 Sample library: models and media you pick, loaded only then.**
- *Architecture:* a catalog (`samples` manifest: id, name, kind, size, licence, credit, file) shown as
  a **Samples** section in the Asset Browser, and in each asset picker that takes that kind (Avatar,
  3D Model, Motion, Audio Player, LUT FX…). Nothing is in the app bundle or downloaded up front:
  picking a sample fetches its file once from the site (`/samples/…`, or a pinned URL for big ones)
  into the asset library (IndexedDB), so flows reference it like any asset and it works offline after.
  Each card says its licence and credit before it loads. Examples can name samples; the import
  prompt lists them like other sites.
- *First entries:* the maintainer's likeness (`dog-simulator/app/assets/human.glb`, 0.6 MB, the
  reduced form of the `moheeb.fbx` that FERRULE and ARBOR embed) and the dog (`dog.glb`, 5.5 MB,
  animated), both the maintainer's own and his to include (the dog-simulator LICENCES say reuse asks
  him; he asked); the pink and black robot humanoid: **ARBOR's placeholder body** (the maintainer's
  pick, 2026-12-02), the Quaternius Universal Animation Library mannequin (CC0) coloured per vertex
  `#2b2b2e` / `#fe0386`, stored as `bodyData` JSON in `~/Downloads/arbor (3).html` (7,622 vertices,
  65 bones, 22 clips, 1.5 MB) and rebuilt by its `I_()`: a script turns it into a skinned GLB with
  its clips; CC0 motion clips (Quaternius Universal Animation Library, in dog-simulator's
  `assets-local`); the existing `public/samples` files (Boxy, the wave, glass-cloud, the MIDI loop,
  clip-demo).
- Copies come from the hackbuild repos without changing them.

**U1 Node UI/UX pass, new nodes first.** Go over every node added since 1.9 (Timeline, Duck, the
Characters, Motion, Body → Avatar, LUT FX, LLM → JSON, and the changed Speech to Text and Text to
Speech) against LATCH's node patterns (`docs/architecture/NODE_SPEC.md`, the `ui` rows, the
Properties panel): collapsed and expanded faces, what shows when uncollapsed, ports grouped and
labelled, `when` hiding what a mode doesn't use, readouts, sizes, a11y. Then the older AI nodes.
Fix as found; a short checklist in docs/agents for later nodes.

**U2 Bellows Workstation: node face and Properties panel.** Its node UI and its Properties panel
need work: layout, what each shows, how tracks, strips and macros read there.

**M1 New models in the AI nodes (maintainer, 2026-12-02): Janus-Pro, Gemma 4, Qwen 3.5.** Both
installed runtimes already know them (transformers.js 4.3.2: `gemma4`, `qwen3_5`,
`multi_modality`; web-llm 0.2.89's prebuilt list has Gemma 4 E2B and Qwen 3.5 0.8B–9B).
- *Gemma 4* (E2B, E4B; text, images, audio): LLM and LLM → JSON (WebLLM E2B), Text Generation and
  the vision nodes (ONNX E2B/E4B, `image-text-to-text`).
- *Qwen 3.5* (natively multimodal; there is no separate "VL"): LLM / LLM → JSON (WebLLM 0.8B–9B)
  and the vision nodes (ONNX 0.8B/2B/4B).
- *Janus-Pro*: only the 1B has a browser build (`onnx-community/Janus-Pro-1B-ONNX`); 7B has none and
  wouldn't fit a tab. 1B gives text to image (plan 7.1) and image understanding; say 7B is out of reach.
- Each as a `*.model.ts` spec with sizes from the repo listings, licences from the model cards, and
  the dtype ladders hackbuild measured where it has; checked in Chrome on a small one.

Order: S1 (done, see CHANGELOG), M1, then U1 and U2, all before the
1.12 cold review.

### From the comparison review, 2026-12-02 (1.12–1.13)

`strategy/COMPARISON_REVIEW_2026-12-02.md` checks a ChatGPT comparison against the code and the
other tools' docs. Taken into the plan:

- **E1 Every message counts** (S–M, high): MQTT, WebSocket, OSC, Serial lines and CLASP Subscribe
  get a Received pulse and Deliver: Latest (default) / Every message (in-order queue, one per frame,
  bounded, Dropped count). Today they keep only the last message, with no per-message pulse.
- **P1 Performance view** (S): show the per-node time the engine already measures (sorted list in
  Debug, heat badge on slow nodes).
- **G1 Buffers and GPU compute** (spike, L): a buffer port type and a Compute node (TSL/WGSL) into
  instanced points/particles, through the dormant WebGPU renderer seam (answers TouchDesigner's POPs).
- **K1 Unattended runs**: with kiosk (decision 9): a soak harness and a watchdog.
- Deferred with reasons: a gen~-like visual DSP compiler, a multi-rate engine rewrite, a Node.js
  headless runtime, public performance benchmarks.

Order after U1/U2: E1, P1, then Phase 7's rest (7.4, 7.2, 7.3, 7.9); G1 in the 3D track; K1 with
the kiosk decision.

### Maintenance track (interleave, ~1 week total)

Not features, but they stop being optional: toolchain in the Nov-23 order (ESLint 10 flat config
first, since 8 is EOL; then Vite 8 + vitest 5 + happy-dom 21; pinia/router/`@lucide/vue`; TS 6),
one per release, each behind green gates. Electron auto-update (macOS is already signed) once
desktop releases are regular again (decision 2).

### Ongoing / opportunistic

✅ 45dc2f7: June Phase 5 leftovers (`phasor`, `ramp`, `edge`, audio modulation ports, `blur.passes`), D5 audio
param diffing, later FFmpeg nodes, timeline (8.2) and record motion (8.3) after MIDI learn lands
(they share the override layer).

---

## 5. Cut or deferred, and why

| Item | Call | Why |
|---|---|---|
| NPM embeddable editor (Phase 11) | **cut** | No user has asked; it freezes internal APIs as public ones and conflicts with moving fast on the node format. The standalone player covers the "embed" need. |
| Full mobile editor (Phase 10) | **defer** | Phones are performers (Control Panel, Phone Motion, output windows), not editors. Keep the drawers; spend effort on the player and Control Panel on phones. |
| Tutorial system (Phase 10) | **defer, small version later** | The examples and starters already teach; a guided tour is high upkeep. A cheaper form: "Start here" examples with step notes (decision 14). |
| Multiplayer (June Phase 9) | defer | Large; nothing else depends on it. |
| 5.10 splats, 5.11 physics, 5.12 WebXR | defer past 1.12 | Big, niche for the audience compared with MIDI, subflows, player, mapping. |
| 7.8 Agent node, 7.10 EEG | ✅ shipped in 1.19.0 | Agent: cold security review done and its three findings fixed (d6504c04). EEG: verified with a synthetic stream; needs a real Muse. |
| 8.5 CLASP control, 8.6 desktop native bridge / Syphon | defer | Need security review and other-repo work. |
| 4.6 | stays skipped | maintainer's earlier call |
| Jul-23 D1 `pure` flags | hold | perf gain, but a semantics change across 45 nodes (decision 11) |
| SFC → declarative `ui` migration | defer | no user-facing gain |
| Several flows playing at once | design question, after 1.9 | Today the engine runs only the active flow; a tab switch while playing swaps the graph and releases the old flow (output windows close, takes are saved). Performers switching flows mid-show would want the old one to keep running or to crossfade. Needs an engine-per-flow or multi-graph design; scenes and Cue List cover much of the need meanwhile. |
| Analog In default `A0` → a pin number | **no** (decision 55) | Defaults aren't saved in flows, so changing one silently changes old flows; `A0` names the pin and the node explains it. |

---

## 6. Decisions

The maintainer delegated these ("do whatever you think is best", 2026-11-30). Taken as below;
anything outward-facing still waits for an explicit word (standing rule).

| # | Decision | Taken |
|---|---|---|
| 1 | 1.7.1 scope | The full list (§4), built. |
| 2 | Desktop releases | Tag every release from 1.7.1 on (`v1.7.1` right after the merge). No back-tags for 1.6.0/1.7.0: 1.7.1 supersedes them. **Pushing tags waits for the go.** |
| 3 | Issue #1 | Reply drafted (`handoff/DRAFTS_2026-11-30.md`); **posting is the maintainer's.** |
| 4 | CONDUYT SDK/firmware | LATCH-side workarounds only (built, tolerant of a future fix); upstream note drafted. **The CONDUYT repo is untouched.** |
| 5 | Two tabs | Dirty-only writes (1.7.1) + BroadcastChannel with tombstones (1.8.0), as planned. |
| 6 | Subflows until 1.9 | Leave as they are (README and CHANGELOG say they don't run yet); the runtime is 1.9.0's first item. |
| 7 | MIDI scope | Messages + clock + learn in 1.8.0; MIDI files after. |
| 8 | Standalone player | Default when it's built: both an exported HTML file and a `latch.design/play` route; code nodes from someone else's flow stay disabled unless the viewer trusts it (same rules as import). Revisit before building (security). |
| 9 | Kiosk mode | Deferred: Electron changes beyond any plan need the maintainer's sign-off first. |
| 10 | Order after 1.9 | 3D → characters → AI, as planned. |
| 11 | `pure` flags on data/string nodes | Held: only with the dirty-equivalence golden extended to those nodes first. |
| 12 | Electron auto-update | Yes, from GitHub releases, in the maintenance track once releases are tagged regularly. |
| 13 | Leftover dev-browser flows | Left alone: some may be the maintainer's. |
| 14 | Tutorial system | The cheap form later (step notes on "Start here" examples); no guided tour. Built on `release-1.10`. |
| 15 | Kenney kits / Characters category | No hosting of kits for now; a "Characters" drop-in category when Phase 6 starts (parity plan default). |
| 16 | Shipping `release-1.9` (2026-12-01, maintainer: "decide what's best") | One release, **1.9.0**: roadmap 1.9.0 plus nearly all of 1.10.0 (both already reviewed) and the items below. Pushed and PR'd with CI and a Netlify preview; the merge waits for the maintainer to listen (the Workstation's sound changed and no one has heard it). Later releases renumber from 1.10. |
| 17 | Two tabs, MIDI mappings (1.8.1 audit 9) | The tab used last applies them: a BroadcastChannel claim on focus, a lone tab claims, a closing owner hands on; focus moving to an output window keeps the owner (installations). Built (66d73e1). |
| 18 | Secrets in your own Copy / Export | Ask, with "leave them out" focused (blank in the copy); include for your own backups; Cancel. Export all asks too. Built (2cc462b). |
| 19 | Connections inside subflows | They are already one workspace-wide list (one manager, loaded at startup, saved with every flow), so a subflow uses the same connections as everything else. Keep it; no per-subflow connections. |
| 20 | Text 3D font | JetBrains Mono (OFL, the UI font) via `@fontsource`, plus any TTF/OTF/WOFF by URL; opentype.js bundled and pinned (three's TTFLoader imports it from a CDN at runtime: not shipped). Built (9d244c8). |
| 21 | Clip Player example asset | A model generated by `scripts/make-clip-demo.mjs`; LATCH ships no third-party models. Built (9d244c8). |
| 22 | Replicator | N copies of a subflow by the same inline expansion (`rep#k/inner`), lists split across copies (toggle), outputs gathered into lists (typed any), Copy Index inside; max 64 copies within the node budget. Built (cb28aae). |
| 8″ | Standalone player, how it's built (2026-12-01, under "decide what's best") | The **player file** is a small HTML page with no script (its policy allows none) that opens the `latch.design/play#…` link: the flow is inside it, and it needs latch.design to play. A self-contained offline page isn't possible as one file (the runtime is ~100 MB with lazy WASM), and a zip of the build is a later option if anyone asks. **Storage** (8′e): the player opens a database of its own per flow (`latch-play-<SHA-256 of the link, 128 bits>`), chosen before any app code loads; opening storage before that throws, so it can never fall back to the library. The player never loads saved flows, settings or connections, and installs no agent tools. Links made in the desktop app point at latch.design. The player's Start overlay lists what the flow can reach (declared devices and models, the hosts named in its settings, defaults included, addresses wired into URL/host inputs, file saving); the import prompt lists them too. Player links also lose credentials found in text (logins in URLs, key parameters, webhooks, auth headers); code travels as written. Built on `release-1.10`; cold-reviewed (`AUDIT_2026-12-01_1.10.md`). **Open:** its own origin (`play.latch.design`) so trusted code can't reach the library: the maintainer's call (DNS, Netlify). |
| 8′ | Standalone player, security rules (revisited 2026-12-01; building it is a later L item) | (a) Two forms: an exported single HTML file with the flow inside, and `latch.design/play#…` with the flow in the URL fragment (never sent to the server). No `?src=` remote loading in v1, so latch.design never hosts someone else's payload. (b) Code nodes stay off unless the viewer chooses "Trust and run" in the import trust prompt, which also lists what the flow can reach (network endpoints, camera, microphone, MIDI, serial, Bluetooth, HID, files). (c) Secrets never travel: player exports always blank them (decision 18's helper). (d) Nothing starts before a click: a Start overlay is the gesture for audio and permission prompts. (e) No editor, no agent access (WebMCP off), and storage scoped to the flow (no access to the viewer's LATCH library). (f) Same CSP and COEP as the app. |
| 23 | 7.4 Segment everything (2026-12-02, "do whatever you think is best") | Not FastSAM (AGPL upstream): **Segment Everything runs on SlimSAM** (Apache-2.0, the model Segment Anything already loads), a grid of point prompts on one embedding, filtered by SAM's scores and de-duplicated. No new model, no licence question. Built (989ac40). FastSAM stays unshipped. |
| 24 | Connections: edits and never-connected ones (same) | **Edits apply without a reload** for the network protocols (MQTT, WebSocket, OSC, HTTP, CLASP: `reconfigure`, then the manager's reconnect; 83c8dbd). Bluetooth devices (BLE, Muse, Buzz, printer) keep the device they were paired with: an edit there means pairing again. **Nodes still don't connect a connection nobody connected**: a connection opens when its owner connects it or turns on its Auto-connect; a flow (perhaps someone else's) shouldn't open network connections by itself. |
| 25 | G1 (same) | **WGSL only** (GPU code, like the Shader node's GLSL; TSL would be JavaScript, a code node: not taken). **In 1.13**, the 3D track, on local `release-1.13` off `release-1.12` (41ede9a); `spike-g1` kept as it is. Shipping it still waits for the word, and Windows/Linux GPUs and the packaged app are unchecked. |
| 26 | `toolchain-vite8` order (same) | Ship 1.10 → 1.11 → 1.12 as reviewed; the toolchain goes **on its own after 1.12** (rebased locally as `toolchain-vite8-1.12`), not inside a feature release, so a build problem points at one change. |
| 27 | Store values of a deleted flow (R7) | Deleted with the flow (f865908); values shared by all flows stay. |

| 28 | Credentials in your own Copy / Export (2026-12-03) | The person may include them: the ask lists what it found (password fields and credentials in text) and takes all, none or some. Player links still never carry them (8′c). To build (NEXT_STEPS W1). |
| 29 | Framing latch.design (same) | Allowed: no `frame-ancestors` / `X-Frame-Options`. A web CSP is optional and must not restrict framing. |
| 30 | Runtime code from CDNs (same) | Pin by SHA-256 (as FFmpeg's core is); don't self-host. MediaPipe WASM, the onnxruntime-web dev build, transformers 3.5.1 `dist/`, EmulatorJS, WebLLM model libraries (NEXT_STEPS W2). |
| 31 | Large files (same) | Split with separation of concerns, reuse and behaviour parity, one file per change behind characterization tests (`REFACTOR_PLAN_2026-12.md`). |

| 32 | Player on its own origin (2026-12-04, maintainer) | **Not now**: the player stays on `latch.design/play`. |
| 33 | Dirty execution mode (2026-12-04, "do whatever makes sense") | **Not shipped; stays off.** It can only skip the cheap pure math nodes (microseconds each), so it buys nothing measurable. Deleting it is a W6 cleanup, not 1.12: it runs through custom-node registration (`registerExecutor`'s `pure`), the deferred-result path, 27 node specs and five test files. |
| 34 | Live2D (2026-12-04, maintainer) | **Go**, no licence worry (it reads their format). Cubism Core was to load from Live2D's CDN pinned by SHA-256 (30); **2026-12-05 he said host it** ("its fine if we host that live2d file"): Core 5.1.0 is served with the app, with Framework 5-r.4 (the last for Core 5.1). |
| 35 | DMX (same) | **DMX Out over Web Serial** (Enttec Pro framing and Open DMX) in 1.12.0; Art-Net/sACN on the desktop through the bundled CLASP in 1.14.0 (moved behind kiosk, 2026-12-04). `plans/INSTALLATIONS_PLAN_2026-12.md`. |
| 36 | Bundled CLASP (same) | The desktop app runs CLASP's own `clasp` router and `clasp-service` bridges from the release binaries, pinned. Off until turned on, localhost unless a token is set, and bridges patched through to the nodes. 1.13.0, after a spike. A CLASP build with every protocol is asked of the maintainer then. 1.14.0. |
| 37 | Kiosk mode (decision 9, same) | **Build it** with K1's watchdog: 1.13.0, after 1.12.0 ships the desktop updater (`plans/INSTALLATIONS_PLAN_2026-12.md`). |
| 38 | Update notice reloading by itself (same) | **No.** A show or unsaved work would be cut off; it keeps its Reload button. Installations use the desktop kiosk. |
| 39 | Desktop updates (decision 12, same) | Now that releases publish: macOS updates itself (update.electronjs.org); Windows and Linux get a notice with a download link. First in 1.12.0. |
| 40 | Workstation's New Seed (2026-12-06, "make those other decisions for me") | Writes the next seed into Seed, so the flow keeps the song (1ffb6c66). |
| 41 | Thermal Printer presses while busy (same) | One waits, the latest press's picture (3bebf039). |
| 42 | Audio Analyzer's bands (same) | Musical split for new nodes; saved nodes and the four examples tuned to it keep Wide (2a6a34a8). |
| 43 | MediaPipe (same) | Vision 1.3; the Audio Classifier stays on 1.1.1, since 1.2+ triples its download for speech features it doesn't use (22bb3f31). |
| 44 | Character memory (same) | Off by default; per flow, node and card; Reset keeps, Forget and flow deletion delete; recall by meaning only while MiniLM is loaded, never downloaded for it; 2000 kept, least recently used dropped (fbe226a6). |
| 45 | Gestures (same) | Layered in Motion over the playing clip with a blend back, not by switching Clip (ee9dd60b). |
| 46 | Live2D arms (same, on his report) | Arms toward the camera draw in front; a raised hand shows the model's own raised drawing (Natori: B right, D left, the nearest he has) (1a238b34). |
| 47 | Character memory's reach (2026-12-06, the post-1.15.0 review) | Scoped to the page's storage (editor or each played flow); one open copy per page, shared by its nodes; one tab at a time by a Web Lock, the other says Remember is paused. Sharing across tabs would need `@hackbuild/memory` to take ids from the database: a package change, not made (07f3b599). |
| 48 | Changing a control's default (same) | Keep the old value as the definition's default and give new nodes the new one through `initialData`: presets store only what differs from the defaults, so a new default changes old presets (cb2fe113). |
| 49 | MediaPipe without WebAssembly SIMD (same) | Say which browsers it needs before downloading; no second, no-SIMD runtime for browsers that old (7476c21c). |
| 50 | Character Chat's context (same) | Counted per model (`contextTokens` on the model spec, 4,096 default); on a refusal halve, then the last message alone, then a clear error (4531479c). |
| 51 | Physics (5.11) | Rapier compat (inlined wasm, no CDN), lazily loaded; World wired to each Body by a `physics` port; floor on by default; a body's bounce and friction are its own against the floor; Spin Drag default 0.05 (c5270c6b). |
| 52 | WebXR (5.12, built ff5fa517) | XR draws from its own synchronous loop while the engine runs on; buttons on Render 3D; verified with IWER, a headset check is the maintainer's (`plans/WEBXR_5.12_2026-12-06.md`). |
| 53 | Import prompt for files without code (2026-12-07, "make the decisions") | A file that can use the camera or microphone, serial, MIDI, Bluetooth or HID devices, connections or named hosts asks Open or Cancel first; shaders, models, the GPU and saving files don't count. An import while playing stops first, before anything changes (59e336fe; review fix). An agent's import (`latch_import_flow`) gets no second prompt: its tool already asks the person on every call. |
| 54 | Subflow presets, scenes and agent tools (same) | Presets and scenes read every control a node has; a Subflow node's presets are kept per subflow (`subflow:<id>`). Five agent tools mirror Ctrl+G/E/Shift+G (b3f30b74, bacc011c). |
| 55 | Left as they are (same) | **DMX In: no** (no hardware to test; Art-Net in through CLASP later). **Analog In keeps `A0`** (it names the pin and the node explains it; a new default would change old flows). **Render 3D keeps checking `isSessionSupported` on load** (three's VRButton does the same, and it labels the buttons). **No raw FFmpeg command node** (a shared flow could carry any argument string, which is code in all but name and would need the trust prompt; the task nodes cover the uses). |
| 56 | Mocari (2026-12-25) | **Keep it.** Native Live2D stays on the vendored Mocari (`native/third_party/mocari`), whatever its provenance; Ayagami stays parked. |
| 57 | Phone remote relay (2026-12-25) | **The public relay**, relay.clasp.to, with a scoped CLASP token per session; not one the desktop app runs. |
| 58 | Docs site (2026-12-25) | **latch.design/docs**, built with the web deploy (VitePress; plan in `RUST_CORE_EVERYWHERE_2026-12-25.md`, alongside). |
| 59 | Where the work lives (2026-12-25) | All on `rust-rework` until it is fully done; merging to main is considered then. **Merged 2026-12-28 (#33).** |
| 60 | The TypeScript engine (2026-12-25) | **Kept, whole**, as a package that drops in as an engine (`engine/engines.ts`); Rust with hosts is the default and the two mix. Nothing is deleted at a flip. |

**Still needs the maintainer (2026-12-01):** the word to ship 1.10 (1.9.0 shipped); Live2D (Cubism Core licence);
whether the player gets its own origin (8″); kiosk mode (decision 9); accepting Apple's developer agreement (macOS release builds);
whether to send the CONDUYT note upstream; the hardware hand tests.
