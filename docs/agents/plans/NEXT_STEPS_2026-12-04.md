# Next steps after 1.10.2 (2026-12-04)

Follows `NEXT_STEPS_2026-12-03.md`. There, W1–W4 are done and shipped in 1.10.2 (W3.4, dirty mode, is
still the maintainer's call). This plan takes W5's first item (characters) as **1.11.0**, with the
1.10.2 audit's carry-overs. It ships on the maintainer's word. Branch `release-1.11.0`, from main
(e69dd1f4).

## Audit before planning (2026-12-04)

- **Production:** latch.design serves 1.10.2: cross-origin isolated, 394 nodes, no console errors.
  The desktop release run failed at macOS notarization again (Apple's agreement), as for 1.10.0
  and 1.10.1.
- **GitHub:** no open issues or pull requests.
- **`npm audit`:** DOMPurify 3.4.17 (high: a `SAFE_FOR_TEMPLATES` bypass), inside Monaco. **Not
  affected:**
  - Monaco carries its own copy (`esm/vs/base/browser/dompurify/dompurify.js`), so an npm
    override wouldn't change what runs.
  - No Monaco code turns on `SAFE_FOR_TEMPLATES`, and LATCH never imports DOMPurify.
  - Recheck when Monaco is next updated.
- **Outdated:**
  - Patch and minor updates: Vue 3.5.47, Vite 8.4.1, `@vitejs/plugin-vue` 6.1.1,
    `@lucide/vue` 1.87, prettier, globals, vue-eslint-parser, `@hackbuild/presence` 0.1.7,
    `@w3c/webmcp-polyfill` 0.2.1.
  - Majors held, each its own step later:
    - MediaPipe tasks 1.3: new API and new pins.
    - TypeScript 7 with vue-tsc 3: W6.
    - Electron 45: desktop releases are blocked anyway.
    - nanoid 6.
- **Carry-overs from the 1.10.2 audit:**
  - The one-time Control Panel copy marks itself done only if the first load's save succeeds.
  - Tabs left open across a deploy can't load chunks they haven't loaded yet.
  - A deleted flow's panel entries stay in memory until the panel next mounts.

## The plan for 1.11.0

### A0. Reported from latch.design while planning (done, 2026-12-04)

- **Janus-Pro for Text to Image and VLA.** It loaded twice, ran out of memory and broke Generate.
  Now it:
  - loads once;
  - takes one run at a time;
  - restarts the worker after an out-of-memory load;
  - shows the real failure.
- **Janus-Pro's extra download:** an 8-bit language model it never used (1.24 GB).
- **Caption, Classify, Detect Objects and VLA take a texture,** so a Webcam wires in directly.
- Commits and the Chrome checks are in HANDOFF (2026-12-04, latest).

### A. Maintenance (S) — done, 2026-12-04

Done as below, plus two found in the audit before it: an AI run that runs out of memory says what
to do (8a824740), and **feedback inputs** (e3f8d1f9). A wiring loop silently stopped every node on
it; the barge-in loop Text to Speech's own tip describes was one. An input declared `feedback` now
closes a loop, and nodes a loop stops say so.

1. **Panel-copy flag:** set `latch-control-panel-per-flow` once a later save of every dirty flow
   succeeds, not only the first. Test: the first save fails, a retry succeeds, the flag is set, and
   a control removed afterwards stays removed.
2. **"LATCH was updated" notice:** when a lazy chunk fails to load because a deploy replaced it
   (`vite:preloadError`, or a failed dynamic import of an app chunk), show a notice with
   **Reload**.
   - Never reload by itself: an open tab may hold unsaved work.
   - That is the safe choice of the two in the 1.10.2 audit; the maintainer can still choose
     reloading on its own.
3. **Patch and minor dependency updates** (listed above), behind the gates.

### B. Speech Actions (S–M) — done, 2026-12-04 (1db2fd6f)

What it's for: an LLM writes `[happy] Hello! *waves*`, the voice says "Hello!", and the avatar
smiles and waves as the voice reaches each tag (`@hackbuild/act`).

- **Text to Speech** gets a **Spoken** output: how many characters of the current text the voice has
  reached.
  - Kokoro reports it through `@hackbuild/speak`'s `onProgress`.
  - The system voice reports it through the utterance's `boundary` events.
  - The output is additive; nothing about saved flows changes.
- **`speech-actions`**, a new node in Characters:
  - **Inputs:**
    - Text: a tagged reply, which may still be streaming.
    - Spoken: a number, wired from Text to Speech.
    - Expressions and Clips: optional lists from the Avatar and Motion nodes, so tags are limited to
      what this avatar can do.
  - **Controls:** Mode (tags only, or also infer moods and gestures from untagged sentences).
  - **Outputs:**
    - Say: the clean text, for Text to Speech.
    - Mood, with its amount.
    - Gesture, plus a Gesture trigger.
    - Posture.
    - Cues: the list.
    - Prompt: the lines to add to an LLM's system prompt, listing the tags it may use.
- With no Spoken wired, cues fire as the text arrives, and the node's help says so.

### C. Character (7.7, M) — done, 2026-12-04 (ba852f95)

As planned, with one change of approach: the greeting goes in the system prompt, not as the first
turn, because Gemma's and Mistral's templates refuse a conversation that starts with the character.

- **`character-chat`:** a chat with a persona from a Character Card (V1–V3, JSON or PNG, through
  `@hackbuild/character`).
- **Inputs:** Message, Send, Stop, Reset.
- **Engines:** the same as the LLM node (this GPU, Chrome's built-in model, your endpoint),
  through `chatRuns`.
- **What it keeps:**
  - The conversation history: tagged replies stay in it, so the model keeps tagging.
  - The card's greeting is the first line.
  - `{{char}}`/`{{user}}` are filled in.
  - Lorebook entries come in when the chat mentions them.
- **Outputs:** Reply (with tags) and Text (streaming), Name, Generating, Done, History.
- **Not in 1.11.0:** long-term memory (`@hackbuild/memory` needs an embedding model; a later step).
- Speech Actions' Prompt can be wired into the card's system prompt, so the character tags its
  lines.

### D. The Talking Head example (S) — done, 2026-12-04 (c691bb60), as "Talk with Boxy"

A `talking-head` example already existed (Speak → Lip Sync), so this one is `talk-with-boxy`.
Differences from the plan:
- Lip Sync gained Text, Spoken and Speaking: Text to Speech gives no audio to read, and the system
  voice speaks outside the page.
- No gestures: Boxy has no clips, and Motion holds a one-shot clip's last frame (the wave's is
  arm-up). Gestures want a layer that returns to idle; see After 1.11.0.

- **The chain:** Character → Speech Actions → Text to Speech (Spoken goes back to Speech Actions) →
  Lip Sync on the Avatar.
  - Mood drives Avatar Presence or the Avatar's expression.
  - Gestures drive Motion.
- **Uses:**
  - Boxy, the CC0 demo avatar.
  - A small card written for LATCH and shipped in `public/samples/`.
  - Chrome's built-in model as the default engine where it exists.

### E. Release 1.11.0

- **Checks:**
  - Characterization tests where existing nodes change (Text to Speech).
  - Each new node gets `node.test.ts`.
  - The gates, and `docs:nodes`/`docs:llm` regenerated.
  - Chrome checks on the production build: the Talking Head with the system voice, and Kokoro if
    allowed in that browser.
- **Reviews:** one cold review.
- **Ships on the maintainer's word.**

## After 1.11.0: superseded 2026-12-04 by the maintainer's word

The order is now `INSTALLATIONS_PLAN_2026-12.md`: 1.12.0 (desktop updates, DMX Out, kiosk + K1,
the two Character Chat items), 1.13.0 (bundled CLASP), then Live2D and the list
below.

## After 1.11.0 (the list, still to do after the installations plan)

1. 5.9 Depth to 3D (`@hackbuild/depth-mesh`), then 5.10 Gaussian Splats (Spark).
2. W6:
   - tests for the nodes that have none;
   - the 46 lint warnings, then `--max-warnings 0`;
   - TypeScript 7 with vue-tsc 3;
   - delete dirty mode (decision 33): the engine branch, `pure` flags and sets, their tests.
3. MediaPipe tasks 1.x, with new pins.
4. Long-term memory for Character (`@hackbuild/memory`).
5. Gestures that return to idle: Motion (or a gesture layer) plays a one-shot clip and blends back,
   so Speech Actions' gestures work on any avatar with clips.
6. Character Chat: trim what's sent to the engine's real input quota (Chrome's is small), and cap
   card files at a size with a clear error (audit 1.11.0, low).

## Still the maintainer's

Settled 2026-12-04 (roadmap §6, 32–39): the player's own origin (not now), dirty mode (stays off; deleting it is W6),
kiosk (build), DMX (build), Live2D (go), the update notice (no auto-reload), Apple's agreement
(signed). Left: none of the old list. New, for 1.13: a CLASP release built with every protocol.

## Previously the maintainer's (kept for the record)


- Dirty mode.
- Apple's agreement, then "Re-run failed jobs".
- Kiosk mode.
- DMX over Web Serial.
- The player on its own origin.
- The Live2D licence.
- Whether the update notice should reload by itself.
