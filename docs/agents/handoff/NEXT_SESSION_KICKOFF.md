# Next-session kickoff (written 2026-12-03)

Paste everything below the line as the first message of a fresh Claude Code session in
`/Users/obsidian/Projects/lumencanvas/latch`. It is self-contained; the files it names hold the detail.

---

ultrathink You're continuing **LATCH** ("Live Art Tool for Creative Humans"): a free, MIT, node-based
creative-coding environment, web (latch.design, Netlify) and desktop (Electron Forge). Vue 3 + TypeScript
+ Vite 8, Pinia 4, Vue Flow, Three.js, Tone.js + bellows, Transformers.js/ONNX/MediaPipe/WebLLM in the
browser, Dexie. 394 nodes in 22 categories; each node is `src/renderer/registry/<category>/<id>/node.ts`
(definition + executor) with its test beside it. The maintainer is Moheeb Zara.

## Standing rules (from the maintainer; they override defaults)
- No AI attribution in commits, PRs or tags: no Co-Authored-By, no "Generated with". Author stays Moheeb
  Zara. Keep his email private. Commit messages: imperative subject, body says why (match `git log`).
- Never push, open PRs, merge to main or tag without his word (merging deploys latch.design; a tag
  builds the desktop apps). Never change the hackbuild, CLASP or CONDUYT repos without asking.
- Stop and ask when a decision isn't covered by the plans, or a security-relevant change (Electron
  permissions, popups, IPC, code-running nodes, trust prompts) goes beyond what a plan states.
- Few subagents, token-efficient; a single cold reviewer before each release (give it the code, not
  your conclusions). Build it yourself otherwise.
- Don't answer browser permission prompts (camera, MIDI, …): his. Don't turn on agent access (WebMCP)
  in the browser: his setting. Browser checks use the Claude in Chrome extension tabs, not Playwright
  windows.
- Never assume: read the implementation or verify. A fix comes with a test that fails without it.
  `npm run typecheck` before calling anything done.
- Plans, audits and session notes go in `docs/agents/` (not user docs). `docs/agents/HANDOFF.md` is the
  running log, newest first: add an entry each session.

## Where things are
**These docs are on branch `post-1.10.0`, not on the main checkout's `release-1.12`** (which has older
copies, and July's kickoff). Read them with `git show post-1.10.0:<path>` until you have a worktree on
that branch (below), then read them there.
- `CLAUDE.md`: architecture map, conventions (per-node state in `defineNodeState`; changing saved
  data = bump the spec's `version` + `migrate()`).
- `docs/agents/README.md`: index of agent docs (which are current, which historical).
- `docs/agents/HANDOFF.md`: start from the top entries (2026-12-03 night / latest / later).
- `docs/agents/plans/ROADMAP_2026-12.md`: plan of record; decisions in §6.
- `docs/agents/plans/NEXT_STEPS_2026-12-03.md`: **the work order for this session and after**
  (workstreams W1–W6, decisions 28–31, release mapping, what waits on the maintainer).
- `docs/agents/plans/REFACTOR_PLAN_2026-12.md`: breaking up the large files with parity.
- `docs/agents/plans/STATUS_2026-12-03.md`: every plan's status and parity vs Node-RED/Max/TouchDesigner.
- `docs/agents/AUDIT_2026-12-03_full-sweep.md`: codebase numbers, findings #1–23 (fixed/open),
  architecture, monoliths. `docs/agents/AUDIT_2026-12-02_1.10.0.md`: the release audit (#1–19).
- `docs/agents/plans/NODE_PARITY_PLAN_2026-11.md`: design reference for node items (§5).
- Your memory directory (loaded automatically) has the project facts and lessons; `roadmap-2026-12.md`
  is the running summary.

## State (2026-12-03)
- **Web 1.10.0 is live** (main = 1341ace). **Desktop users are on 1.5.0:** every release run fails
  macOS notarization (Apple's developer agreement, his to accept; then "Re-run failed jobs" on run
  46998655958). Create Release needs all four builds; don't publish without macOS (the README links
  `releases/latest/download/…`).
- **`post-1.10.0`** (local, unpushed, 36 commits on main, gates green, cold-reviewed): the 1.10.1
  candidate. It fixes: a high security hole (imported flows switching their own disabled code back on);
  Stop not ending a running frame and a hung async node freezing the engine; a throwing `migrate()`
  stopping load and disabling autosave; autosave covering only the open flow; imports accepting invalid
  files; Monaco swallowing Space/Enter in Chrome; dropped MQTT/WebSocket/OSC/CLASP links staying
  "connected"; MQTT Disconnect being undone; Body → Avatar bowing (faces looked blacked out);
  credentials in text leaking into exports/agent reads; EmulatorJS pinned to 4.2.3; plus Dependabot
  #16/#18's updates, Pinia 4, `@lucide/vue`, and −4,500 lines of dead code (pixi.js gone).
- **`toolchain-router5`** (local, one commit on `post-1.10.0`): vue-router 5.6.1, gated. Ships after 1.10.1.
- Open GitHub: Dependabot #18 (covered by `post-1.10.0`; close after 1.10.1 ships). No issues.
- Main checkout (`/Users/obsidian/Projects/lumencanvas/latch`) is on `release-1.12` with **his dev
  server on :5173** (Vite 5): don't switch branches or `npm install` there without asking. Work in a
  worktree: `git worktree add <your scratchpad>/wt-post post-1.10.0 && cd <it> && npm ci` (its own
  node_modules). Worktrees from the old session's scratchpad (`wt-113`, `wt-tool`, `wt-tool12`) may be
  gone: `git worktree prune`. Branches live in the main repo either way.

## Decisions he took 2026-12-03 (record kept in NEXT_STEPS)
28. People may include credentials in their own exports if they choose (the ask exists; make it list
    what it found and allow some/all/none). Player links still never carry them.
29. Other sites may frame latch.design (no frame-ancestors / X-Frame-Options).
30. Pin runtime code from CDNs by SHA-256; don't self-host it.
31. Break up the large files per the refactor plan, with parity.

## This session's plan
1. Read `NEXT_STEPS_2026-12-03.md`, the top of `HANDOFF.md`, and `AUDIT_2026-12-03_full-sweep.md`.
   Check `git log --oneline -5 post-1.10.0`, `gh pr list`, `gh run list --limit 5` and
   `gh release list --limit 2` for anything that changed (he may have shipped 1.10.1 or accepted Apple's
   agreement). Ask him whether to ship 1.10.1 if he hasn't said.
2. **W1** credentials-in-export modal (S), then **W2** runtime pinning (M; fetching the transformers
   3.5.1 files once to hash them is part of the approved task: say which files and sizes as you do),
   then **W3** fresh ids for re-imported nodes (the data-loss bug), on a branch from `post-1.10.0`
   (e.g. `release-1.10.2`). Commit per item, tests that fail without each fix, Chrome checks.
3. Cold review of the branch (one reviewer), fix, record in `docs/agents/` and `HANDOFF.md`.
4. Then the refactor (W4) one file per change, or W5 features (7.7 Character + `speech-actions`),
   whichever he prefers; ask if he hasn't said.

## Gates and checks
- `npm run typecheck` (pre-existing `.vue` module warnings are expected), `npm run lint:check` (0 errors;
  46 warnings, all in tests), `npx vitest run` (452 files, ~4,650 tests), `npx vite build`.
- If the machine is busy (`sysctl -n vm.loadavg` far above the core count; other sessions run tests),
  timing tests can fail: rerun them alone, then the full suite when it's quiet. Don't call a flake a pass
  without rerunning.
- Browser: `npx vite build && npx vite preview --port 5198 --strictPort` from the worktree; a port is its
  own origin (own IndexedDB). In the page, Pinia is
  `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s`. Make scratch flows
  named `zz …` and delete them after (store `deleteFlow` + the IndexedDB `flows` row + a
  `BroadcastChannel('latch-flows')` `{ kind: 'deleted', flowId }`). Never delete flows you didn't make
  ("zz worker check" on :5198 predates; leave it). Avoid anything that opens `confirm()`: the code editor
  modal asks on close with unsaved changes, so press Save first.
- Comparing with shipped code: build another worktree with a temporary Vite config (its own `cacheDir`
  and `outDir`) and preview it on another port.
- Desktop: `npx electron-forge package`, run the app with `--user-data-dir=<scratch>`; never against
  `~/Library/Application Support/latch` (his real data).

## Gotchas learned the hard way
- zsh: no `timeout` (use `perl -e 'alarm 60; exec @ARGV' cmd`); `${=VAR}` to word-split; quote
  `--include='*.ts'` globs.
- Monaco 0.55+ in Chrome used EditContext (a div) unless `editContext: false` (`MONACO_TEXT_INPUT`); keep
  that on every `monaco.editor.create()` (a test enforces it).
- Connection adapters: a close with no reason from `connected` is "Connection lost"; mqtt.js emits
  `close` before `end()` calls back (let the client go before ending it). Prove state-machine paths with
  a fake that follows the library's real event order, not by reading.
- `services/ai/ai.worker.ts` is built as an IIFE: no dynamic `import()` in it.
- Component tests: import the stores before any `.vue` (circular `markRaw` crash); stub `Handle`.
- Monaco vendors its own DOMPurify: an npm override changes nothing shipped (its advisory isn't
  reachable: Monaco never sets `SAFE_FOR_TEMPLATES`).
- The 1.10.0 release run's macOS job fails on notarization until Apple's agreement is accepted.
