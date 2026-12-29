# Deferred work: a plan for each item (2026-12-08)

Everything `ROADMAP_2026-12.md` §5 deferred or held, with what it is, how it would be built, its
size, and a recommendation. Several items change shape in light of `RUNTIME_TARGETS_2026-12.md`:
they become parts of that work rather than separate projects.

## 7.10 EEG Classify

- **What it is:** a node that learns your own brain states (for example "focus" against "rest",
  or imagined left and right hand) from a few labelled minutes of EEG, then outputs the state
  live. It complements Muse EEG, which already gives band powers, focus/calm ratios, blinks and
  jaw clenches.
- **Devices:**
  - **Muse 2 and Muse S (built in):** Muse EEG already reads them over Web Bluetooth: four
    channels (TP9, AF7, AF8, TP10) at 256 Hz.
  - **OpenBCI Ganglion (4 channels, BLE) and Cyton (8–16 channels, USB dongle):** the
    research-grade boards makers use. A reader node would go through Web Serial or Web
    Bluetooth (new, S–M).
  - **Lab Streaming Layer (LSL):** the standard bus for lab EEG (Emotiv, g.tec, Brain Products
    through their LSL apps). Browsers can't speak it; through a CLASP or desktop bridge (8.6)
    or a runtime target it could.
  - **Neurosity Crown:** cloud SDK. Skip; it isn't local-first.
- **How:**
  - `@hackbuild/biosignal` (0.1.2, already published) does the work: zero-phase filters,
    epoching, a Riemannian tangent-space classifier in a Rust wasm core with grouped
    cross-validation, and model export.
  - The node takes raw channels from any reader. It has Record (label A / label B), Train,
    Save Model and live Predict + Confidence outputs, and stores the model as a flow asset.
- **Size:** M (node and training UI), plus S–M per extra device reader.
- **Recommendation:** build it after the runtime work starts; it's niche. Do it sooner if a
  show needs it. Hardware to test with is the blocker: a Muse at minimum.

## 7.8 Agent node

- **What it is:** a node that runs a small local agent loop (perceive, decide, act) with
  `@hackbuild/agent` (0.1.6, published). Its tools are LATCH's own agent tools, so a flow can
  change itself or other flows.
- **Why it was deferred:** a flow that edits flows is an attack path. An imported file could
  carry an agent with a malicious goal.
- **How:**
  - It counts as a code node for trust: imported disabled, enabled by a person.
  - Its tool tiers are the WebMCP ones: read freely, edit with the per-call consent prompt,
    consequential tools always asking.
  - Every change is one undo step and glows, as agent edits do today.
- **Size:** M, plus a security review (one cold reviewer).
- **Recommendation:** build it after R1 of the runtime plan. An agent driving a deployed flow
  through the control tree is the more useful version.

## 8.5 Control from anywhere

- **Folds into runtime R2 and R5 (the control tree).** It is the same thing: exposed controls
  at `/latch/<flow>/<node>/<control>` over CLASP, off by default, with CLASP identity.
- **Size:** M. It can ship early from the browser (the editor publishes its own tree) before any
  server target exists.
- **Recommendation:** do it as R2's first slice, because it proves the control-tree design.

## 8.6 Desktop native bridge, Syphon

- **Native CLASP bridge in Electron:** UDP OSC, Art-Net/sACN and MIDI through the bundled
  `clasp-service` (stdio JSON). The spike is in `CLASP_BUNDLE_SPIKE_2026-12-04.md`. Folds into
  runtime R4 (host services) on the desktop target.
- **Built 2026-12-28, in Rust (`native/crates/latch-host-share`).** Syphon (macOS) via `node-syphon`, and Spout (Windows): these share textures with
  Resolume, MadMapper and OBS. They need the GPU texture handed to the main process, which is
  hard with three's context in the renderer. Spike it first (S); full support is M–L. NDI stays
  deferred.
- **Recommendation:** the bridge with R4. **Syphon spike done 2026-12-08:** `SYPHON_SPIKE_2026-12-08.md`
  (N-API so no rebuild; its postinstall fetches an unpinned framework binary, so build that from
  source; first slice is a desktop Syphon Out over IPC pixels).

## 4.6 Show control through CLASP

- **What it is:** whole DMX universes as one CLASP set, which needs an upstream CLASP change.
  It was skipped by the maintainer's call.
- **Recommendation:** keep it skipped until the runtime's `device.dmx` adapter exists. Then
  decide whether CLASP or a direct Art-Net adapter carries it.

## Several flows playing at once

- **Folds into runtime R1** (an engine per flow). The editor would then let a flow keep running
  in a background tab, with a "playing" marker on its tab, and crossfade between flows with the
  existing scene morph.
- **Size:** M once R1 lands; L without it.

## Multiplayer

- **Two different things go by this name:**
  - **Shared runtime:** several people's phones or browsers controlling and seeing one running
    flow. This is runtime R5: the generated front end plus the control tree. It needs
    per-client state for things like cursors (CLASP params under
    `/latch/<flow>/clients/<id>`). M on top of R5.
  - **Collaborative editing:** two people editing one flow, Figma-style. It needs a CRDT (Yjs)
    over the flows store, presence, and conflict rules for node data. L, and it touches undo,
    history and persistence.
- **Recommendation:** shared runtime first, with R5. Collaborative editing only if users ask.

## Full mobile editor

- **Still deferred.** Phones are performers: the Control Panel, Phone Motion and the generated
  front end (R5) all strengthen that role.
- **What would change the call:** tablet users asking to patch. Then the work is touch
  wiring, a bottom-sheet node library, and a long-press menu. M–L.

## Guided tutorial

- **The cheap form is done:** "Start here" examples with step notes (decision 14).
- **A next small step:** steps that check the flow, so a step ticks itself off when the wire or
  node exists. That costs S, using the `flowSnippets` step format and the same graph checks
  `latch_validate_flow` uses.
- **No guided overlay tour.**

## `pure` flags on stateless nodes (held, decision 11)

- **What it is:** marking about 45 stateless nodes `pure` so the engine can skip them when their
  inputs haven't changed. It's a performance gain, but it changes semantics: a node that reads
  time or randomness silently freezes if it's marked wrong.
- **Revisit with R0:** the capability annotation reads every node anyway, and the classifier
  can prove purity (no `ctx.now`, no state, no random). Then the flags are checked, not
  guessed.
- **Size:** S on top of R0.

## NPM embeddable editor (cut)

- **Reopened as runtime R8:** `@latch/editor` + `@latch/runtime` + `@latch/targets`. The old
  objection (it freezes internal APIs) still holds, so publish only after R1 has produced a real
  host interface and R6 a target schema worth committing to.

## Suggested order

1. **The runtime track:** R0, then R1, then R2 with 8.5 as its first slice, then R3.
2. **Folded into that track:**
   - several flows at once (after R1)
   - the `pure` flags (after R0)
   - the 8.6 bridge (with R4)
   - shared-runtime multiplayer (with R5)
3. **Stand-alone, when wanted:**
   - EEG Classify (with a Muse)
   - the Agent node (after R1)
   - tutorial checks (S, any time)
   - a Syphon spike
4. **Still deferred:** the mobile editor, collaborative editing, NDI, 4.6.
