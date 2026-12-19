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
- 346 of 408 nodes are ported and 69 of 111 flows run natively. Everything that's left without one
  of his calls (RUST_REMAINING §4) is the GPU host's 3D draw.
- The 3D draw: `native/crates/latch-gfx/src/gpu3d.rs` mirrors the store into three.c (our fork
  virgilvox/three.c, branch `webgpu-screen-msaa`, as the submodule `native/third_party/three.c`)
  and draws on latch-gfx's wgpu device. `env3d.rs` makes Environment 3D's PMREM (the room, and the
  sky ported to WGSL). `latch_core::three::tube` builds tubes, equal to three's to the bit. The
  pixel check is `tests/pixels/three.ts` (Chrome, the app's own renderer; `receiver.mjs` on
  :5298, `npm run dev`) against `tests/pixels3d.rs`.
- Of the 16 3D gallery flows, 11 draw whole natively.

## Next, in order
1. **Render 3D's effects.** `latch-gfx/src/fx3d.rs` is written: three r187's UnrealBloom, Bokeh,
   Output and Vignette passes in WGSL, after three.c draws into an external half-float target with
   depth. It isn't wired yet. The wiring is a script, `wire_fx.py` in the scratchpad: it adds
   `mod fx3d;`, gives `Host::draw` a queue, and adds the external-target path and an `effects`
   pixel case. If the scratchpad is gone, redo it from the description in HANDOFF. Chrome's
   reference `native/pixels/three/effects.*` is recorded. Set the held limits from the first
   measurement. Check firefly-bokeh with `latch run <flow> --frames 30 --png <dir>`; the flow docs
   come from `native/vectors/_flows/gallery-*.json`.
2. **Material maps**: a `CanvasTexture` whose `image` is a latch-gfx texture becomes
   `t3_texture_from_wgpu` of that texture. Pass a texture lookup into `Host::draw`. Rows already
   match (latch-gfx row 0 is the bottom, which is v = 0).
3. **Neon Hills** needs displacementMap, bumpMap and wireframe: additions to the three.c fork.
   Spark Fountain needs three.quarks' sprites (a ShaderMaterial). Splat Galaxy needs splats.
   Also still missing: an HDRI (an RGBE loader) and Render 3D's depth output.
4. Hold the upstream three.c PR (the fork's MSAA commit 6908321). three.c's test suite needs Linux
   EGL plus Dawn, which this Mac can't run. Ask him whether to turn on Actions on the fork.

## Tell him at the end
The Depth to 3D control bug, the radial-gradient recorder gap, the Audio Player quirks, the
bellows-manager order gap, platform `Math.pow` ulps (fixed in CI), three.c's sticky `last_error`,
the translucent-blend difference (linear vs encoded, by design per N9 §2), and the question about
the fork's Actions.
