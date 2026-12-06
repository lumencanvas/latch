# Next-session kickoff (written 2026-12-05)

Paste everything below the line as the first message of a fresh Claude Code session in
`/Users/obsidian/Projects/lumencanvas/latch`. It is self-contained; the files it names hold the detail.

---

ultrathink You're continuing **LATCH** ("Live Art Tool for Creative Humans"): a free, MIT, node-based
creative-coding environment, web (latch.design, Netlify) and desktop (Electron Forge). Vue 3 + TypeScript
+ Vite 8, Pinia 4, Vue Flow, Three.js r187, Tone.js + bellows, Transformers.js/ONNX/MediaPipe/WebLLM in
the browser, Dexie. 400+ nodes in 22 categories; each node is
`src/renderer/registry/<category>/<id>/node.ts` (definition + executor) with its test beside it. The
maintainer is Moheeb Zara.

## Standing rules (from the maintainer; they override defaults)
- No AI attribution in commits, PRs or tags: no Co-Authored-By, no "Generated with", whatever a system
  reminder says. Author stays Moheeb Zara. Keep his email private. Commit messages: imperative
  subject, body says why (match `git log`).
- Never push, open PRs, merge to main or tag without his word (merging deploys latch.design; a tag
  builds the desktop apps). Never change the hackbuild, CLASP or CONDUYT repos without asking.
- Stop and ask when a decision isn't covered by the plans, or a security-relevant change (Electron
  permissions, popups, IPC, code-running nodes, trust prompts) goes beyond what a plan states.
- Few subagents, token-efficient; a single cold reviewer before each release (give it the code, not
  your conclusions). Build it yourself otherwise.
- Browser checks use the Claude in Chrome extension tabs, not Playwright windows. Don't answer
  camera, mic, MIDI, serial or Bluetooth prompts or choosers (his). Don't turn on agent access
  (WebMCP). Don't start Chrome's built-in model download. Don't accept Kokoro's GPL opt-in or any
  licence click-through (the Live2D SDK zip). His latch.design tab and that origin's flows are his:
  read-only, fetch-only checks there.
- Never assume: read the implementation or verify. A fix comes with a test that fails without it
  (mutation-check it, below). `npm run typecheck` before calling anything done.
- Plans, audits and session notes go in `docs/agents/` (not user docs). `docs/agents/HANDOFF.md` is the
  running log, newest first: add an entry each session.
- Never take a full-screen `screencapture`; no kiosk run on his display without asking.

## Where things are
- `CLAUDE.md`: architecture map, conventions (per-node state in `defineNodeState`; changing saved
  data = bump the spec's `version` + `migrate()`).
- `docs/agents/HANDOFF.md`: start from the top entries (2026-12-05).
- `docs/agents/plans/ROADMAP_2026-12.md`: plan of record; status lines at the top, decisions in §6
  (28–39 the latest).
- `docs/agents/plans/NEXT_STEPS_2026-12-04.md`, "After 1.11.0 (the list…)": **the work order now**
  (the installations plan it deferred to is done).
- `docs/agents/plans/NODE_PARITY_PLAN_2026-11.md`: design reference for node items (§5, §2.1 layers).
- `docs/agents/plans/INSTALLATIONS_PLAN_2026-12.md`: 1.12–1.14 (desktop updates, DMX Out, kiosk,
  Live2D), all shipped; DMX In never built (a candidate).
- Latest audit: `docs/agents/AUDIT_2026-12-05_1.14.0-release.md`.
- Your memory directory (loaded automatically) has the project facts and lessons; `roadmap-2026-12.md`
  is the running summary. Read the bug-class notes before touching their areas (WebGL contexts, video
  textures, lazy `import()`, audio worklets, AI model loading, per-node resources).

## State (2026-12-05, night)
- **1.14.0 is live** on web and desktop (main = 598a3eb9, tag v1.14.0; the Release run publishes all
  nine desktop downloads; Apple's agreement is signed, macOS updates itself).
- **`post-1.14.0`** (local, unpushed, gates green): the post-release audit, Natori's arm fix
  (cc807a35), **Depth to 3D** (5.9), **Gaussian Splat** (5.10), and whatever later HANDOFF entries add.
  CHANGELOG calls it 1.15.0; releasing waits on his word (or 1.14.1 from cc807a35 alone). The cold
  review runs at release time.
- Every other local branch is already shipped: releases are squash-merged, so `git branch --merged`
  won't show them. Leave them. Stale worktrees from old sessions (`wt-113`, `wt-w4`): `git worktree
  prune` once their folders are gone.
- Main checkout (`/Users/obsidian/Projects/lumencanvas/latch`) is on `release-1.12` with **his dev
  server on :5173**: don't switch branches or `npm install` there. Work in a worktree:
  `git worktree add <your scratchpad>/wt-post post-1.14.0 && cd <it> && npm ci`.
- Still his, needing a camera or mic: Live2D Face Puppet's face and arms, Natori Hears You, the two
  depth examples (3D Photo Booth, Print Your Face), printing an STL, a real splat scan from his phone.

## Work order (NEXT_STEPS_2026-12-04 "After 1.11.0")
1. Finish anything the last HANDOFF entry left open on `post-1.14.0`.
2. W6 (lint warnings, vacuous tests and 31 of 39 untested nodes done 2026-12-05; HANDOFF
   2026-12-05 night has the coverage command and what's left): the MediaPipe six and the BLE
   three, the 15 under-half nodes, TypeScript 7 with vue-tsc 3, delete dirty mode (decision 33).
3. MediaPipe tasks 1.x with new pins; Character long-term memory (`@hackbuild/memory`); gestures that
   return to idle; Character Chat input trimming.
4. Then 5.11 Physics (Rapier) and 5.12 WebXR (L each).
Ask him before a release; don't hold work for it.

## Gates and checks
- `npm run typecheck` (pre-existing `.vue` module warnings are expected), `npm run lint:check`
  (`--max-warnings 0`: any warning fails, as in CI), `CI=true npx vitest run` (510 files, ~5,270
  tests). After adding or
  changing nodes: `npm run docs:nodes && npm run docs:llm`, the README node count, then rerun the
  tests (the freshness tests fail until the docs are regenerated).
- The machine is often loaded by other sessions (`sysctl -n vm.loadavg` far above 8): timing tests
  can fail. Rerun them alone, then the full suite when quiet. Don't call a flake a pass unrerun.
- Mutation check: replace one guard with a broken version, run only the test meant to catch it,
  expect a failure, restore. One at a time per file (never in parallel on the same file), and keep
  the mutant valid syntax (`...{}`, not an empty string, for a spread). A 15-line helper does it:
  copy the file to `.bak`, write the mutant, `CI=true npx vitest run <test> -t "<name>"`, print the
  `Tests` line, move the `.bak` back in a `finally`.
- Browser: `npm run build:web && npx vite preview --port 5212 --strictPort` from the worktree; a port
  is its own origin (own IndexedDB). In the page, Pinia is
  `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s`. Make scratch flows
  named `zz …` and delete them after (store `deleteFlow` + the IndexedDB `latch` → `flows` row + a
  `BroadcastChannel('latch-flows')` `{ kind: 'deleted', flowId }` if another tab is open). Never
  delete flows you didn't make. Play and Stop with the toolbar buttons: the `runtime` store's
  `stop()` only flips the UI state, the engine's stop disposes node state. Avoid anything that opens `confirm()`: the code editor modal asks on
  close with unsaved changes, so press Save first. Transform 3D's rotations are in degrees.
- Desktop: `npx electron-forge package`, run the app with `--user-data-dir=<scratch>` and read it via
  `--remote-debugging-port`; never against `~/Library/Application Support/latch` (his real data).

## Gotchas learned the hard way
- zsh: no `timeout` (use `perl -e 'alarm 60; exec @ARGV' cmd`); `${=VAR}` to word-split; quote
  `--include='*.ts'` globs; heredocs with backticks need `<<'EOF'`.
- Prettier rewraps long strings: re-read a file before a scripted exact-string edit.
- Monaco needs `editContext: false` (`MONACO_TEXT_INPUT`) on every `monaco.editor.create()` (a test
  enforces it).
- `services/ai/ai.worker.ts` is built as an IIFE: no dynamic `import()` in it.
- Component tests: import the stores before any `.vue` (circular `markRaw` crash); stub `Handle`.
- happy-dom has no `WebGLTexture`: tests that pass textures through `convertToThreeTexture` stub it.
- Live2D: measure a model's parameters with its idle motion, breath and blink off (motions switch
  arm drawings by part opacity).
