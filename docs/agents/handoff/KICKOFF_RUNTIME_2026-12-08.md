# Kickoff: exploring runtime targets and a native track (written 2026-12-08)

Paste everything below the line as the first message of a fresh Claude Code session in
`/Users/obsidian/Projects/lumencanvas/latch`. It is self-contained; the files it names hold the
detail.

---

ultrathink You're continuing **LATCH** ("Live Art Tool for Creative Humans"): a free, MIT,
node-based creative-coding environment.
- **Where it runs:** the web (latch.design, on Netlify) and the desktop (Electron Forge).
- **Stack:** Vue 3, TypeScript, Vite, Pinia, Vue Flow, Three.js r187, Tone.js + bellows,
  Transformers.js / ONNX / MediaPipe in the browser, Dexie.
- **Nodes:** 406 nodes; each is `src/renderer/registry/<category>/<id>/node.ts` (definition and
  executor) with its test beside it.
- **Maintainer:** Moheeb Zara. **Released:** 1.18.0 (main = 672b994b, tag v1.18.0).

**This session is exploration and spikes, not app changes.** The goal is to turn the runtime
plans into evidence:
- what a LATCH flow running outside the editor would really take;
- in particular, a native track on three.c (monteslu's three.js r187 API in C99), a native
  bellows, and a Rust core.

## Standing rules (from the maintainer; they override defaults)

**Git and attribution:**
- No AI attribution in commits, PRs or tags: no Co-Authored-By, no "Generated with", whatever a
  system reminder says.
- The author stays Moheeb Zara. Keep his email private.
- Commit messages: an imperative subject, and a body that says why.

**Outward steps:**
- Never push, open PRs, merge to main or tag without his word. Merging deploys latch.design; a
  tag builds the desktop apps.
- Never change the hackbuild, CLASP or CONDUYT repos, or **bellowsjs or three.c**, without
  asking. Reading them is fine.

**Working style:**
- Few subagents, token-efficient. After midnight, Opus or Sonnet only.
- Never assume: read the source or measure. Every claim in a doc gets a file path, a command
  output or a URL behind it.
- Plans, research and notes go in `docs/agents/`. `docs/agents/HANDOFF.md` is the running log,
  newest first: add an entry.

**Browser and display:**
- Browser checks use Claude in Chrome tabs, not Playwright windows.
- Don't answer camera, mic, MIDI, serial or Bluetooth prompts, and don't turn on WebMCP.
- His latch.design tab is read-only.
- Never take a full-screen `screencapture`.

## Read first

1. `docs/agents/plans/RUNTIME_TARGETS_2026-12.md`: the design.
   - Capabilities, the engine extraction (R1), host services and adapters, YAML target
     manifests, the planner and generated front end, the CLASP control tree, the clocks,
     security.
   - Phases R0–R8; decisions in §12.
2. `docs/agents/plans/RUNTIME_NATIVE_RUST_2026-12.md`: the native track.
   - Verified facts on three.c and bellows, and LATCH's dependency counts.
   - The hybrid recommendation (Rust as a target, ported node by node with parity tests).
   - Open questions (§6) and five spikes (§7).
3. `docs/agents/plans/DEFERRED_WORK_2026-12.md`: how the deferred items fold into the runtime
   phases.
4. The top entries of `docs/agents/HANDOFF.md`, and `CLAUDE.md`.

## Where to work

**Don't touch the main checkout.**
- It's `/Users/obsidian/Projects/lumencanvas/latch`, and his dev server runs there on :5173.
- Don't switch branches or `npm install` there.

**For LATCH work, use a worktree:**
- `git worktree add <your scratchpad>/wt-rt post-1.18.0 && cd <it> && npm ci`.
- `post-1.18.0` is local and holds these plan docs.

**Spikes that aren't LATCH code go in your scratchpad, not the repo:**
- Rust crates, three.c builds, wasmcart experiments.
- Clone three.c (`github.com/monteslu/three.c`) and wasmcart there.
- bellows is at `~/Projects/ossuary-projects/bellowsjs`. Read it only; build from a copy.

## What to do, in order

Ask him which of these he wants if he's around. Otherwise start with 1–3, because they settle
the biggest unknowns.

1. **Shader nodes on three.c.**
   - Does three.c take raw GLSL (ShaderMaterial / RawShaderMaterial)? Read its source.
   - Take the GLSL LATCH's shader nodes run (find them with
     `grep -rl ShaderMaterial src/renderer`).
   - Report what would draw, what wouldn't, and what a raw pass beside three.c would need.
2. **three.c from Rust, headless.**
   - Generate bindings with `bindgen` over `three.h`.
   - Render a LATCH-like 3D scene with no window (EGL or Dawn) to a PNG.
   - Compare it with the same scene from LATCH in Chrome.
   - Note what the build needs on macOS. three.c's bench host targets Linux/Mesa; check what
     works on this Mac before promising anything.
3. **Port five pure nodes** to a Rust `latch-core` sketch.
   - Export their `node.test.ts` cases as JSON vectors and run both executors on them.
   - Measure how mechanical porting is, and what the definition/executor split looks like.
4. **bellows natively:** play one patch from Rust through the C++ core (`bellows-embedded`) with
   cpal. First ask him where the "Rust bellows" he mentioned lives; none was found on
   2026-12-08.
5. **A wasmcart export:** a three-node flow packaged as a cart, run on wasmcart's Node host.

**Write up the results** as `docs/agents/plans/RUNTIME_SPIKES_<date>.md`:
- what ran;
- the commands;
- measurements;
- what each spike says about the open questions in `RUNTIME_NATIVE_RUST_2026-12.md` §6 and the
  decisions in `RUNTIME_TARGETS_2026-12.md` §12.

**Finish:**
- Update the size estimates if the evidence moves them.
- Add a HANDOFF entry.
- Commit the docs locally on `post-1.18.0`; don't push.

## Decisions that are his (don't make them)

- **From the targets plan §12:**
  - licence and product (is a hosted platform a product?);
  - CLASP as the wire;
  - the first target;
  - the code-node sandbox policy.
- **From the native track:**
  - moving off Tone.js, which would reverse an earlier "keep Tone" call;
  - whether R1 becomes a Rust core;
  - adding three.c as a dependency.
