# LATCH — Project Rules & Context for AI Agents

## Commit & attribution rules (MANDATORY)

- **NEVER add Claude / AI attribution to git commits.** Do not append
  `Co-Authored-By: Claude ...`, `Generated with Claude Code`, `🤖` trailers, or
  any similar AI-authorship line to commit messages.
- **No AI attribution anywhere in git history or PR bodies** — commit messages,
  PR descriptions, and tags must read as if authored by the human maintainer.
- Author/committer identity stays the human's (`Moheeb Zara`). Do not set or
  suggest a Claude author/committer.
- Write commit messages in the repository's existing voice: concise, imperative
  subject line, body explaining *why* when non-trivial. Match the style of
  recent commits (e.g. `Fix connection-added event not being emitted`).
- Only commit or push when explicitly asked. If on `main`, branch first.

## What LATCH is

Node-based creative flow programming environment ("Live Art Tool for Creative
Humans"). Vue 3 + TypeScript + Vite, packaged for web and desktop (Electron
Forge). 408 nodes across 22 categories (2026-12-08; `docs/nodes/README.md` has the live list). Targets creative coders, VJs,
installation artists, hardware hackers, IoT makers.

Key libraries: Vue Flow (node editor), Pinia (state), Three.js (3D/shaders),
Tone.js + Meyda (audio), Transformers.js + ONNX Runtime + MediaPipe (in-browser
ML), Dexie (IndexedDB), `@clasp-to/core` (realtime connectivity — first-party
LumenCanvas protocol).

## Architecture map

- `src/renderer/registry/<category>/<id>/node.ts` — one node's **declaration**: definition, buttons
  (`actions`), `migrate`, with `node.test.ts` and `node.vectors.ts` beside it. A new or custom node
  has its executor here too. Its `performance` declares a Control Panel tile, drawn by a
  `PanelTile.vue` beside it or from its controls. Scaffold: `npm run new-node -- <cat> <id>`.
- `packages/engine-ts/` — the built-ins' **TypeScript executors** (`src/nodes/<category>/<id>.ts`),
  a chunk the app fetches only when it runs one. Its README says what goes where. Only
  `engine/tsNodes.ts` and tests import it.
- `src/renderer/engine/hybrid/` — the Rust core in the page: the engine, and one host class a domain
  in `host/`.
- `src/renderer/engine/ExecutionEngine.ts` — graph execution (topo sort, per-frame rAF loop)
- `src/renderer/components/nodes/BaseNode.vue` — generic node UI shell
- `src/renderer/services/` — audio / visual / ai / connections / clasp services
- `src/renderer/services/remote/` — the phone remote: the computer's end and the phone's, over
  relay.clasp.to. `src/renderer/remote/` is the phone's page (`/remote`): it has no engine and no
  library, so nothing the Control Panel imports may bring three.js, Tone or the database with it.
- `src/renderer/stores/` — `flows` (graph), `runtime` (execution), `ui`, `controlPanel`, `assets`, `connections`, `nodes`
- `docs/` — public docs: `nodes/` (generated node reference), `architecture/`, `AGENT_ACCESS.md`
  (WebMCP), `LLM_REFERENCE.md` (generated; everything an LLM needs to write flows).
- `docs/agents/` — material for coding agents and the maintainer, not users: `HANDOFF.md` (the
  running session log, newest first), `plans/` (the plan of record is `ROADMAP_2026-12.md`),
  audits, `handoff/`, `strategy/`, `archive/`. Put new plans, audits and session notes here.
- `native/` (branch `rust-rework`) — the Rust port of the engine and the pure nodes, checked
  against vectors the TypeScript tests record. `native/README.md` says how it works; the plan is
  `docs/agents/plans/RUST_REWORK_PLAN_2026-12.md`.

## Dev commands

```bash
npm run dev          # web dev server (Vite)
npm run dev:electron # electron-vite dev
npm run build        # vue-tsc --noEmit && vite build
npm test             # vitest (watch)
npm run test:unit    # vitest run
npm run typecheck    # vue-tsc --noEmit
npm run lint         # eslint --fix
npm run docs:dev     # the docs site (latch.design/docs), built from docs/ by VitePress
npm run docs:build   # the same into dist/web/docs (build:web runs it)
npm run docs:nodes   # regenerate docs/nodes from the definitions
npm run docs:llm     # regenerate docs/LLM_REFERENCE.md + public/llms*.txt
```

## Working conventions

- Match surrounding code style. Per-node state goes in `defineNodeState` (its `dispose` runs on
  Stop and on delete) — resource leaks have been a recurring bug class here.
- Changing what a node saves (renaming or removing a control, changing a value's meaning or a
  default): bump the spec's `version` and add `migrate(data, from)` in its `node.ts`. Both load
  paths (file import, IndexedDB restore) run it; see `services/nodeMigrations.ts`.
- A button (`actions` in `node.ts`) only presses (`press`, or `pressWhilePlaying`), and the executor
  takes the press (`takePress`; `ctx.take_press` in Rust). It must not touch the TypeScript
  executor's state: on the core that's empty, and the button would do nothing.
- Changing what a ported node does (`native/ported.json` lists them) changes its vectors, and
  CI's Native Replay fails until the Rust executor matches. Re-record with
  `LATCH_VECTORS=$PWD/native/vectors npm run test:unit`, then `cd native && cargo test`.
- Run `npm run typecheck` before declaring work done. Pre-existing `.vue` module
  resolution warnings are expected; don't chase them.
- Never assume — read the actual implementation or verify with research before
  changing behavior.
