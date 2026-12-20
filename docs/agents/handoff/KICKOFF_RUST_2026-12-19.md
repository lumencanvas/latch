# Rust rework kickoff (written 2026-12-19)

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
`LATCH_VECTORS=$PWD/native/vectors`, `cargo fmt --all --check`, and clippy `-D warnings` in seven
variants: the workspace; `-p latch-gfx --features gpu`; latch-net and latch-cli with `hid`;
latch-net with `camera`; latch-cli with `camera,gpu`; latch-three with `gpu`. Then the whole cargo
suite; `-p latch-nodes --test vectors` with no differ rows; `-p latch-gfx --features gpu` with
`LATCH_PIXELS3D=$PWD/pixels/three`; `-p latch-cli --features gpu`; `-p latch-three --features gpu`.
The gates take about an hour. While they run, don't edit any compiled .rs file, don't build with
cargo, and don't touch the vectors.

## Where things stand
- Read first: `docs/agents/HANDOFF.md` (top entries, 2026-12-19),
  `docs/agents/plans/RUST_REMAINING_2026-12-15.md` (counts, what's left, greedy order) and
  `docs/agents/plans/N9_3D_2026-12-18.md` (the 3D host, step 4 and the pixel check).
- 357 of 408 nodes are ported and 74 of 111 flows run natively (2026-12-20: all nine OpenCV nodes,
  `latch-cv`). Left without one of his calls: Remember natively, VRM/Avatar, Render 3D's depth.
- The 3D draw: `native/crates/latch-gfx/src/gpu3d.rs` mirrors the store into three.c (our fork
  virgilvox/three.c, branch `latch`, as the submodule `native/third_party/three.c`)
  and draws on latch-gfx's wgpu device. `env3d.rs` makes Environment 3D's PMREM (the room, and the
  sky ported to WGSL). `latch_core::three::tube` builds tubes, equal to three's to the bit. The
  pixel check is `tests/pixels/three.ts` (Chrome, the app's own renderer; `receiver.mjs` on
  :5298, `npm run dev`) against `tests/pixels3d.rs`.
- Of the 16 3D gallery flows, 11 draw whole natively.

## Next, in order
1. Done since this was first written: Render 3D's effects (`fx3d.rs`) and Instances 3D's glow
   (the `glow` extension, built at run time by the fork's builder, fork branch `latch`). The
   submodule follows the fork's `latch` branch now.
2. Also done: wireframe (fork 80196a1), wired material maps, Heightfield 3D (the `heightfield` and
   `heightwire` extensions), so Neon Hills is whole; and live fetches without a timeout no longer
   abort (Animated Model 3D loads on the wall clock).
3. Also done: Particles 3D's sparks (the `quarks` extension) and Gaussian Splat's splats (the
   `splat` extension), so Spark Fountain and Splat Galaxy are whole.
   An HDRI loads and lights natively too (`hdr.rs`, `Gfx::set_fetch`), from a URL, a
   `data:` URL or a `blob:` URL (the library's, a picked file's).
   Sized points draw too (Points 3D and Depth to 3D's cloud: `points`, `depthpoints`).
   Wired maps are mipmapped as WebGL's are.
   Next: splats' spherical harmonics, 3D Model's textures. Render 3D's depth output waits:
   Include Depth is broken in the app itself (HANDOFF, evening audit), his call first.
4. Hold the upstream three.c PRs (the fork's MSAA commit 6908321, the runtime extension
   builder 80d259b, and wireframe 80196a1). three.c's test suite needs Linux
   EGL plus Dawn, which this Mac can't run. Ask him whether to turn on Actions on the fork.

## Tell him at the end
The Depth to 3D control bug, the radial-gradient recorder gap, the Audio Player quirks, the
bellows-manager order gap, platform `Math.pow` ulps (fixed in CI), three.c's sticky `last_error`,
the translucent-blend difference (linear vs encoded, by design per N9 §2), and the question about
the fork's Actions.
