# Rust rework kickoff (written 2026-12-19, brought up to date 2026-12-20)

Paste everything below the line as the first message of a fresh Claude Code session. It stands on
its own; the files it names hold the detail.

---

ultrathink Continue the LATCH Rust rework on branch `rust-rework` (draft PR #33) in the main checkout
`/Users/obsidian/Projects/lumencanvas/latch` (no standing worktrees since 2026-12-25: for a PR on
main, add a temporary worktree from `origin/main` and remove it after the push). Never merge it;
nothing goes to main.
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
- 407 of 408 nodes are ported and all 111 shipped flows run natively (2026-12-23; the Village
  flows on the Function node's three.js bridge, `latch-code/src/three.rs`). The coverage test
  prints the live counts. Everything that
  needs no decision from him is done: OpenCV in pure Rust (`latch-cv`), the avatars on his crates
  (`latch-net/src/avatar/`), Speech Actions and Lip Sync ported from his JS packages, Depth and
  the live detectors on a host AI service call, Text to Speech on the macOS system voice (the
  `speech` feature).
- The 3D draw: `native/crates/latch-gfx/src/gpu3d.rs` mirrors the store into three.c (our fork
  virgilvox/three.c, branch `latch`, the submodule `native/third_party/three.c`) on latch-gfx's
  wgpu device. Pixel check: `tests/pixels/three.ts` (Chrome; `receiver.mjs` on :5298,
  `npm run dev`) against `tests/pixels3d.rs`. Every 3D gallery flow but Sound City draws whole.

## What's left: 37 nodes, routes chosen (2026-12-20)
By 2026-12-23 one is left, Agent, which waits on his call; the list below is as it stood on the
20th.
`native/unported.json` names each node's route; a port moves its id to `native/ported.json` (the
unported test fails until it does). His calls: bundle everything on desktop, fetch on web; nothing
browser only; one-maintainer open source is fine; the app stays non-commercial. Order, by flows:
1. **MediaPipe**: Audio Classifier, Pose, Face and Hand are done, checked against the recorders'
   fake (`fakeMediaPipe.ts`). The C API at 1.3.0 (the browser's release) is built from source in
   CI (`libmediapipe.yml`) and fetched by `native/fetch-runtime.sh`; the live host is next to
   write (HANDOFF, 2026-12-20 night). Gesture, Object and Segmentation are done too (they complete no flow).
2. **Depth, YOLO** (4 and 3 flows): their logic is done on a host AI call (`Net::ai_depth`,
   `ai_detect`); the host side is `ort` on the same ONNX files.
3. **Live2D** (3 flows): the node's logic is done on host calls (`Net::live2d_*`, HANDOFF
   2026-12-23); the renderer behind them is next: Ayagami plus our own motion, expression and
   pose players. Until then a native host answers "Live2D isn't in this build".
4. The one-shot models' logic is done on `Net::ai_infer` (Sentiment, Text Generation, Feature
   Extraction, Text Transform, Image Classification, Object Detection, VLA, Image Captioning;
   HANDOFF 2026-12-23), and so is the AI Endpoint picture path (`AiEndpoint::ask`, a JPEG from
   `Gfx::canvas_jpeg_url`). Speech Recognition is done too (Sing It Back), and MediaPipe Gesture,
   Object and Segmentation, Text to Image (`Net::ai_infer_progress`) and both Segment nodes
   (`Net::ai_segment`, `Gfx::texture_pixels`), Audio to MIDI (`Net::ai_audio_to_midi`) and Split
   Stems (`Net::ai_separate_stems`, `ai_infer_cancel`): every model node is native.
5. FFmpeg (all five), Record Video and Record Audio are done on host calls (`Net::ffmpeg_*`,
   `record_*`, the audio graph's PCM tap), which completed GIF Maker, the last flow that waited
   on nodes; Location, Phone Motion and Texture Display are done too. The hosts behind them (a
   bundled FFmpeg, a real encoder) aren't built. Screen Capture is done on `Net::display_*`
   (its ScreenCaptureKit host isn't built). Video Player is done on `Net::video_*` (no host
   plays files yet), the Emulator on `Net::emulator_*` (no libretro host yet), and CLASP Video
   Send and Receive on `Net::codec_*` (no host has WebCodecs yet). Left: Agent.
6. **The audio host** (docs/agents/plans/AUDIO_HOST_2026-12-23.md): `latch run` built with
   `--features audio` plays the graph on web-audio-api (cpal), and `--wav <file>` renders it to a
   file without a device. Built: the context, Gain, Signal, Oscillator, PeriodicWave, the
   readings, bellows' kernel, Tone's effects, Player and decoding, the tap, PCM tap and Looper
   worklets, Audio Code (latch-code's QuickJS). Not built: the microphone (no prompt), media
   elements (no video host), bellows' voice probe, a Chrome comparison. CI doesn't build the
   feature (cpal needs ALSA on Linux; ci.yml waits on his answer).
A model node gets two checks: its logic replayed exactly against a recorder fake's answers, and
the native model against the browser's within a tolerance (a Chrome harness). This Mac is macOS
12.7: macOS 14+ routes build here but can't run.

## Tell him at the end
The Depth to 3D control bug, the radial-gradient recorder gap, the Audio Player quirks, the
bellows-manager order gap, platform `Math.pow` ulps (fixed in CI), three.c's sticky `last_error`,
the translucent-blend difference (linear vs encoded, by design per N9 §2), the question about
the fork's Actions, and everything in the 2026-12-20 HANDOFF entries (Motion BVH only, Lip Sync
not reading a voice's own mouth, Kokoro not native, the Character Chat card fix).
