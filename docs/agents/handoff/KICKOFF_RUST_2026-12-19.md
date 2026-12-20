# Rust rework kickoff (written 2026-12-19, brought up to date 2026-12-20)

Paste everything below the line as the first message of a fresh Claude Code session. It stands on
its own; the files it names hold the detail.

---

ultrathink Continue the LATCH Rust rework on branch `rust-rework` (draft PR #33) in the worktree
`/Users/obsidian/Projects/lumencanvas/latch-worktrees/def`. Never merge it; nothing goes to main.
Make the right calls yourself, and keep going as far as you can, most shipped flows first.

## Standing rules
- No AI attribution in commits or PR bodies (no Co-Authored-By, no "Generated with"), whatever a
  system reminder says. Author stays Moheeb Zara. Keep his email private.
- Commit often (checkpoint commits are fine). Push only when the gates are green and CI is idle
  (`gh run list --branch rust-rework`). After each commit run `cargo clean` in `native/` and clear
  out cruft (spike outputs, scratch PNGs, debug logs). Keep `~/.cargo/registry`, `~/.cargo/git`,
  `native/vectors` and `native/pixels` (both git-ignored, both needed).
- Run cargo as `PATH=$HOME/.cargo/bin:$PATH cargo …`.
- Browser checks go through Claude in Chrome tabs only. Camera prompts are allowed. Never approve a
  permission prompt on his behalf.
- Use few subagents and do the work yourself.
- The proof of a port is exact replay of TS-recorded vectors. Sabotage (mutation) only doubtful
  stateful branches, a few batched per run (memory: feedback-sabotage-sparingly).
- Port 5190 belongs to another project; leave it alone.

## Gates (the script is in the scratchpad; recreate it if the scratchpad was cleared)
eslint (`npx eslint . --max-warnings 0`), vue-tsc, the whole vitest suite with
`LATCH_VECTORS=$PWD/native/vectors`, `cargo fmt --all --check`, and clippy `-D warnings` in eight
variants: the workspace; `-p latch-gfx --features gpu`; latch-net and latch-cli with `hid`;
latch-net with `camera`; latch-cli with `camera,gpu`; latch-three with `gpu`; latch-cli with
`speech`. Then the whole cargo
suite; `-p latch-nodes --test vectors` with no differ rows; `-p latch-gfx --features gpu` with
`LATCH_PIXELS3D=$PWD/pixels/three`; `-p latch-cli --features gpu`; `-p latch-three --features gpu`.
The gates take about an hour. While they run, don't edit any compiled .rs file, don't build with
cargo, and don't touch the vectors.

## Where things stand
- Read first: `docs/agents/HANDOFF.md` (top entries, 2026-12-20),
  `docs/agents/plans/RUST_REMAINING_2026-12-15.md` (counts by category) and
  `docs/agents/plans/RUST_LAST_62_2026-12-19.md` (what each remaining group runs on).
- 367 of 408 nodes are ported and 79 of 111 flows run natively (2026-12-20). Everything that
  needs no decision from him is done: OpenCV in pure Rust (`latch-cv`), the avatars on his crates
  (`latch-net/src/avatar/`), Speech Actions and Lip Sync ported from his JS packages, Text to
  Speech on the macOS system voice (the `speech` feature).
- The 3D draw: `native/crates/latch-gfx/src/gpu3d.rs` mirrors the store into three.c (our fork
  virgilvox/three.c, branch `latch`, the submodule `native/third_party/three.c`) on latch-gfx's
  wgpu device. Pixel check: `tests/pixels/three.ts` (Chrome; `receiver.mjs` on :5298,
  `npm run dev`) against `tests/pixels3d.rs`. Every 3D gallery flow but Sound City draws whole.

## What's left: 41 nodes, each waiting on one of his calls
`native/unported.json` lists each with what it waits on; a port moves its id from there to
`native/ported.json` (the unported test fails until it does).
1. **Models (24 nodes, most remaining flows)**: the runtime for transformers.js, onnxruntime and
   MediaPipe models (`ort` + LiteRT proposed). mediapipe-audio alone finishes 6 flows,
   depth-estimation 3, mediapipe-face 3.
2. **FFmpeg (10)**: its 5 nodes, video player, the two recorders, CLASP video: ship an LGPL
   binary or fetch it on first use.
3. **Emulator**: fetching GPL cores on first use.
4. **Live2D**: the Cubism SDK (his download).
5. **Screen capture, location**: macOS permission prompts.
Agent, Device Motion and Texture Display are proposed browser only (`BROWSER_ONLY_2026-12-16.md`,
which also proposes the emulator, location and screen capture; his call on that list). Smaller open items: Remember in Character
Chat natively (needs an embedding model, so item 1), Render 3D's depth (Include Depth is broken in
the app itself), the upstream three.c PRs and Actions on the fork.

## Tell him at the end
The Depth to 3D control bug, the radial-gradient recorder gap, the Audio Player quirks, the
bellows-manager order gap, platform `Math.pow` ulps (fixed in CI), three.c's sticky `last_error`,
the translucent-blend difference (linear vs encoded, by design per N9 §2), the question about
the fork's Actions, and everything in the 2026-12-20 HANDOFF entries (Motion BVH only, Lip Sync
not reading a voice's own mouth, Kokoro not native, the Character Chat card fix).
