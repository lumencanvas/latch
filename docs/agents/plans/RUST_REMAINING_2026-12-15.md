# The Rust rework: what's left, in order (2026-12-15)

The plan of record stays `RUST_REWORK_PLAN_2026-12.md` (phases N0–N8) and
`N4_GRAPHICS_2026-12.md`. This sets out the remaining work against measurements taken on
2026-12-15 at a7c96ae2, and the order to do it in.

## 1. Where it stands (measured 2026-12-19, after the voice nodes, Clip Player, 3D Model, the particles, Gaussian Splat, the sample players and Audio Player)

**Nodes:** 367 of 408 node files native (205 when this plan was written on 2026-12-15).

| Area | Native | Left |
|---|---|---|
| logic, math, string, code, subflows, messaging, conduyt, projection, timing | all (116) | none |
| data | 42/42 | none |
| connectivity, clasp | 25/27 | clasp-video-send/-receive |
| inputs | 16/19 | device-motion, location, screen-capture (xr-input reads as outside a session: no XR natively yet) |
| visual | 50/52 | texture-display, video-player |
| outputs | 5/7 | record-audio, record-video |
| debug | 5/5 | none |
| ai | 6/29 | N7 (llm, llm-json, retrieve, vector-memory, eeg-classify and text-to-speech are native; its system voice is the host's, and no native host has one yet) |
| audio | 50/52 | N6 (audio-output, audio-analyzer, beat-detect, bellows-instrument, synth, poly-voice, the eight bellows effects, bellows-tuning, note-pattern, pitch-detect, the tap's analysers loudness, key-detect and audio-features, looper, audio-code, and the Tone wrappers: audio-delay, reverb, audio-noise, panner-3d, mixer, gain, filter, svf-filter, oscillator, distortion, bitcrusher, compressor, parametric-eq, both envelopes, audio-duck with its WaveShaper curve, wavetable with its DFT as a PeriodicWave; the Bellows Workstation on bellows' clock; Bellows Speak, Singer, Beatbox and Voice Keys, bellows-voice's Singer on the kernel's vocal channels with LATCH's melodies and held keys; bellows-soundfont on bellows' SF2 reader, bellows-granular and sfz-instrument on a host decode call, `Net::audio_decode`, whose replay twin reads WAV; audio-player on Tone's Player as Tone keeps it, its StateTimeline and buffer sources, with bellows' offline pitch shifter and PCM capture's tap). Left: audio-to-midi and stem-split (AI models) |
| 3d | 33/33 | N9 (`N9_3D_2026-12-18.md`): scene, camera, render (its post effects too), transform, material, the five primitives, lathe, line (thin, or a tube), group, four lights, instances, point stream, collide, heightfield, environment (the PMREM and an HDRI's load the host's), pick (three's raycast over generated triangles) physics (Rapier's crate, bit for bit with its wasm), text (opentype.js's reading of a TTF or WOFF, three's shapes, extrusion and earcut), clip-player (three's AnimationMixer), gltf-loader (three's GLTFLoader for glTF and GLB, textures included; no morph targets yet), particles-3d (three.quarks' systems), gpu-particles (its CPU path), points-3d and splat-3d (Spark's own Rust readers) and depth-mesh-3d (his `hackbuild-depth-mesh` crate) all build their three.js scene natively, and the GPU host draws it through three.c (2026-12-19, afternoon; `latch-gfx` `gpu3d.rs`): all 16 3D gallery flows run with `latch run --png`, Environment 3D's room and sky, Line 3D's tubes, Render 3D's effects, Instances 3D's glow, wireframes, wired material maps, Heightfield 3D, Particles 3D's sparks and Gaussian Splat's splats included. Environment 3D's HDRIs load and light natively too. Sized points draw (Points 3D, Depth to 3D's point cloud). Not drawn yet: ambient occlusion, splats' spherical harmonics; the depth output waits on the app's own fix (Include Depth draws nothing in the app, HANDOFF 2026-12-19 evening). | none |
| characters | 9/11 | avatar, avatar-presence (Alive), avatar-motion (BVH), reach, lip-sync, speech-actions, avatar-pose, avatar-face, look-at (on an avatar too); live2d's node logic native 2026-12-23 (its renderer, Ayagami plus our players, is next). The rest: `RUST_LAST_62_2026-12-19.md` |
| opencv, ffmpeg, emulation | 9/15 | all nine OpenCV nodes (`latch-cv`, a pure-Rust port of OpenCV 4.9.0, bit for bit with opencv.js); ffmpeg and emulation: `RUST_LAST_62_2026-12-19.md` |

**Shipped flows:** 79 of 111 run natively (main's four holiday flows, 2026-12-19, need MediaPipe or avatars) (reach-for-the-ball, boxy-waves, talking-head, vr-knock-over and talk-with-boxy on 2026-12-20 late, webcam-edges, duotone-poster, corner-constellations, motion-ink and ghost-presence on 2026-12-20, animated-model-3d, spark-fountain-3d and splat-galaxy on 2026-12-19, 29 on 2026-12-18, 6 on 2026-12-17 night, 6 on 2026-12-16
night, 6 on 2026-12-15, 3 on 2026-12-11): spinning-torus-3d, firefly-bokeh, 3d-scene-studio,
warp-tunnel, neon-hills-3d (their scenes; the pixels wait on the GPU host's draw), year-of-weather,
stream-deck-synth, keyboard-synth, bellows-progression (Synth and Poly Voice), sound-city and
frutiger-aero (Audio Analyzer), vj-audio-shader (Audio Input), audio-reactive (Beat Detect, and
the Oscilloscope's audio input), see-your-voice (Equalizer), midi-file-song (Mixer), melody-synth
(Audio Delay, Reverb), orbiting-sound (Audio Noise, Panner 3D), rule-110-garden (Bellows Tuning), comet-dodge (Group 3D), vase-and-ring-3d (Lathe 3D, Line 3D), pattern-garden (Key Detect, Loudness, Audio Features), crushed-strings (Audio Code), loop-station (Looper), day-goes-by (Environment 3D), point-at-it-3d (Pick 3D), physics-drop (Physics World, Physics Body), seed-band (Bellows Workstation), title-3d (Text 3D), type-to-speak (Bellows Speak), animated-model-3d (3D Model, Clip Player), spark-fountain-3d (Particles 3D), splat-galaxy (Gaussian Splat), first-sound, hourly-chime, midi-bellows, play-the-keyboard,
play-the-room, endless-melody, liquid-chrome, pop-halftone, restless-shapes, show-settings-yaml, hardware-sketch,
light-painter, neon-static, echo-tunnel, touch-the-light, signal-decay, ink-mandala,
lfo-kaleidoscope, lfo-scope, ramp-laps, value-threshold, shader-output, map-a-surface,
two-faces-of-a-box, warp-a-curved-surface, two-projectors-one-picture, clasp-relay-loopback,
mqtt-listener, midi-note-filter, muse-brain-states, dmx-breathing-light, github-stars (ICU),
show-guardian, webcam-kaleidoscope, blob-cam, thermal-photo-booth, thermal-snap-print (webcam
and snapshot). Measured by
`LATCH_COVERAGE=1 npx vitest run tests/unit/vectors/coverage.test.ts`: `flowSnippets` from
`data/flow-snippets.ts`, each node's `data.nodeType` against `native/ported.json`.

What blocks the rest, in flows (re-measured 2026-12-19, at 346): mediapipe-audio 10, mediapipe-pose 8, avatar 7, avatar-presence 7, mediapipe-face 6,
depth-estimation 4, object-detection-yolo 3, avatar-pose 3, mediapipe-hand 3, lip-sync 3, live2d 3.

Which ports complete the most flows (greedy, re-measured 2026-12-19, at 346): mediapipe-audio +5, mediapipe-face +4, depth-estimation +4, mediapipe-pose +3, object-detection-yolo +3, mediapipe-hand +3, live2d +2, lip-sync +1,
vla +1, text-generation +1, xr-input +1,
avatar-presence +1, avatar-pose +2, avatar-motion +1, avatar-face +1, ...
(cv-optical-flow and cv-background-subtraction finished theirs on 2026-12-20.) MediaPipe and the browser's text-to-speech are browser-only (decision 8), so no flow
is left open without a call of his: particles-3d (three.quarks' systems) finished spark-fountain-3d and splat-3d
(Spark's own Rust readers) splat-galaxy on 2026-12-19, as gltf-loader and clip-player (three's GLTFLoader and
AnimationMixer) finished animated-model-3d; the holiday flows' models wait on their avatars and MediaPipe. audio-player
is native too (2026-12-19, at 346; it finishes no flow alone). The GPU host draws 3D now (2026-12-19, afternoon),
so what's left without a call of his is the draw's gaps, most flows first (the environment and tubes are drawn, so
day-goes-by and vase-and-ring are whole, the effects and Instances 3D's glow make firefly-bokeh whole, and wireframe,
maps and Heightfield 3D make neon-hills whole, quarks' sprites spark-fountain, splats splat-galaxy): every 3D gallery flow draws but Sound City. Sound City's towers wait
on an audio host (cpal), not on 3D. depth-mesh-3d is
native (2026-12-19, at 345, on his `hackbuild-depth-mesh` crate); its three flows wait on depth-estimation.
Singer, Beatbox, Voice Keys, Mouth Voice and Mouth Calibrate are native now (2026-12-19), on the singer manager
Bellows Speak brought, which finishes the voice nodes (N6_VOICE_2026-12-18.md); none finished a flow (each of theirs
needs MediaPipe or speech recognition too). bellows-soundfont, bellows-granular and sfz-instrument are native too
(2026-12-19, at 344); granular's one flow, air-harp, waits on MediaPipe.

## 2. What "done" means

Not 408 of 408. Some nodes are the browser by nature (xr-input, device-motion, screen-capture,
the Live2D and avatar nodes, the emulator), and N5's planner places them in the browser, with
CLASP between the parts. Done is:

- every node either native (`native/ported.json`) or listed in `native/unported.json` with what it
  waits on (one of his calls, including the browser-only list) and why; `tests/unit/vectors/unported.test.ts`
  holds both to the registry (2026-12-20);
- every shipped flow either runs natively or runs split (native core, browser face);
- N8's serverless build.

The browser-only list is his call. The proposal, written after the window-host batch (C below)
settled what a native host can stand in for, is `BROWSER_ONLY_2026-12-16.md`.

## 3. The order

Each batch ends with the gates, a whole-suite recording and replay, a handoff entry, and a push
when CI is idle. Sabotages only where a story's reach is in doubt (state across frames), batched:
the exact replay is what proves a port (since 2026-12-18).

**A. Finish 2D visuals (N4).** Small to medium; no decisions needed.
1. **main-output.** The texture passes to `_input_texture`; the output surface becomes a host
   call (`Gfx` or `Net`), a no-op headless; `--png` already writes it. Keep Awake is a host
   matter (a no-op headless).
2. **shader** (user GLSL, 19 flows). **Done 2026-12-15** (19fad5ad, 801e8481, a9bc466f and the
   wrapping commit after them): replayed exactly, 16 sabotages caught; 7 more shipped flows run
   natively and match (13 of 107); the pixel check's 6 Shader cases match Chrome (plasma within
   1/255, the rest exactly); a saved node older than its definition loads through a native
   `migrate`, checked against the app's over `native/defs/migrations.json`; `hasOwnMain` and the
   declared-uniform test are the app's regular expressions, checked over `native/defs/glsl.json`.
   Left: a custom vertex shader (no shipped flow has one) fails natively with a clear error, a
   renderer gap for later; compile errors carry naga's wording. What was planned:
   - the engine applies special outputs (`_controlUpdates`, `_preset_code`): built 2026-12-15,
     each node's write seen from its next run, a subflow copy's write reaching every copy. The
     whole-flow recorder (`tests/unit/vectors/flows.test.ts`) runs the engine without the flows
     store, so those writes go nowhere there; before Shader flows are recorded it needs the
     store's active flow and the app's graph watcher (`useExecutionEngine.ts`), so the recording
     has the app's timing;
   - a corpus from the shipped flows' shaders, the presets and the shader docs;
   - the fake tracks `compileShader` materials' state, so the `u_texture` size fallback holds;
   - `has_own_main` takes JavaScript's whitespace and line ends;
   - compile errors: naga's wording isn't ANGLE's, so the replay compares "failed or not" and the
     node's error output carries the native text (a documented difference).
   Exit: with main-output, the 7 flows run natively, and the pixel check covers the corpus.
3. **feedback, frame-delay** (targets kept across frames; +2 and +1 flows). **Done 2026-12-15**:
   both replay exactly (6580 and 481 frames), 6 sabotages caught; a new host call,
   `Gfx::delete_render_target` (`deleteRenderTarget`, Frame Delay freeing ring slots), logged as
   `gfxDelete`; echo-tunnel, hardware-sketch and restless-shapes now run natively: 16 of 107.
4. **The rest of the visual list**, re-sorted 2026-12-15 after reading each node:
   - color, color-ramp: plain values, no GPU. **Done 2026-12-15** (`latch-nodes-pure/src/visual/`).
   - image-fx-pixel-sort: a multi-pass shader over two alternating targets, like Feedback.
     **Done 2026-12-15** (`frames.rs`), 4 sabotages caught.
   - pixel-at, analyze-image (+1 flow): the only real read-backs. **Done 2026-12-15**
     (`probe.rs`): the reader is a host call (`Gfx::reader`, `reader_read`, `reader_poll`,
     `reader_free`, plus `render_target`); the fake decides when a read lands and what it holds
     (`gfxReadLate`, `gfxPixels`, else noise from the texture's name) and logs the bytes; the
     replay hands recorded answers back and makes the same noise for the flows; the wgpu
     renderer reads at once and hands over at the next poll. neon-static native: 17 of 107.
     Their shaders' Chrome pixel cases came with A.6.
   - blob-track: **Done 2026-12-16** (`latch-gfx/src/blob_track.rs`): its analysis grid is a second
     canvas read back as the Thermal Printer's is (noise named by the read, both sides), so the
     blobs, ids and drawing replay exactly (856 frames, 29 of 30 sabotages; the miss is luma
     compared unrounded, under 1e-5 against thresholds of 8 to 60). Its flow also needs webcam.
   - image-fx-lut: **Done 2026-12-16** (`latch-gfx/src/lut.rs`, `image_fx_lut.rs`). The table
     is a texture of CPU pixels, a new host call (`Gfx::data_texture`, `data_texture_free`;
     recorded as `gfxDataTexture` with the pixels' FNV-1a, and `gfxDispose`). A `.cube` comes by
     URL through the host's fetch, or from the asset library: `Net::asset_ask`/`asset_answer`,
     recorded as `assetUrl` and answered before the next frame as the app's IndexedDB answers.
     A live host answered "not there" until the asset contract (ASSETS_2026-12-16.md); since
     2026-12-17 `latch run --assets <dir>` answers from that folder and the fetch reads it. Loads are promise chains that outlive Stop and a new file (they still
     fetch; only the result is dropped), so they live in shared state (`Luts`), moved on at
     each LUT FX run and between frames. 965 frames exact; sabotages in HANDOFF. The replay's
     Stop now also runs every GC with no node left, as testNode's `stopNodes` does (the first
     story to render before a Stop showed the gap).
   - snapshot: **done 2026-12-16 (night)**, on the canvas (a texture drawn at its own size,
     `scale` for the mirror, the read an `image-data#<n>` handle).
   - texture-to-data: **done 2026-12-16 (late night)**, on his "the pixels are the contract"
     (DECISIONS). `ImageData` is a handle naming its texture (`image-data-of#texture#<name>`),
     as the recordings tag a texture read back; `base64` and `blob` are `toDataURL('image/png')`, a host call
     (`Gfx::canvas_data_url`) that a recording names by its read
     (`data:image/png;base64,canvas-read-<n>`) and a live renderer encodes
     (`latch_canvas::png`, which `--png` now uses too). The app read a camera's texture at
     512 × 512 (a `<video>`'s `width` is 0; measured in Chrome), squashing it; it now falls back
     to `videoWidth`, as Snapshot does.
5. **corner-pin, mesh-warp** (shaders, +3 flows). **Done 2026-12-15** with output-window (+4: the
   three snippets needed it too); 21 of 107. Both edit by dragging handles on the output
   through the shared pointer, which native hosts don't have yet: without one a drag never
   starts, so the headless port is the app with the pointer never pressed (drags come with C).
   Mesh Warp's grid-size change is reachable headless: it sets an override on itself and
   commits it (`finishDrag`), so native nodes get `Ctx::set_override`, `clear_override` and
   `commit_controls`, applied by the engine as the node returns (commits at the frame's end,
   as data writes are). Its maths (`warp.ts`) is checked against cases the app computes
   (`native/defs/warp.json`); the stories leave the resample out, since the story harness has
   no flows store for the commit to land in.
6. **GLSL forms the native renderer misses** (from the 2026-12-15 audit; no shipped flow has
   them): two declarations on one line, one split over lines, a tab after `uniform` (`to_vulkan`
   works line by line; extract declarations with a regular expression over the comment-free
   source instead); `bvecN` uniforms (hold as `ivecN`, as `bool` is held as int); a used
   `samplerCube`. Each gets a pixel case in `tests/pixels/chrome.ts`.
   **Done 2026-12-15:** `to_vulkan` finds declarations as statements (outside comments,
   directives and braces, to the `;`), keeping line numbers; `bvecN` as `ivecN` + `#define`; a
   `samplerCube` bound to a blank black cube (WebGL reads three's empty cube as black). Chrome
   cases: `shader.layout`, and `node.*` for the four node shaders (pixel-at, analyze-image,
   corner-pin, mesh-warp, two with handles drawn): all within 1/255. No cube case in Chrome: an
   unset cube sampler shares unit 0 with `iChannel0` there, which fails the draw in the app (the
   GPU test covers native's black). A comment inside a declaration makes the app declare the
   uniform twice (`generateUniformDeclarations` misses it): a compile error in both.

**B. DMX out.** dmx-out and dmx-fixture ride the native serial already built in N3. Cheap, and
lighting from a Pi is the installation case.
- **B.1 done 2026-12-15:** dmx-fixture (`latch-nodes-pure/src/outputs/`, 4,988 frames exact, 9/9
  sabotages) and the shared `dmx.ts` helpers (frames per interface, universes, levels,
  addresses; unit-tested against values printed from the app). `parseColor` moved to
  `latch_value::color` for both crates.
- **B.2 done 2026-12-16:** dmx-out (`latch-nodes-pure/src/outputs/dmx_out.rs`). `Net` grew Web
  Serial's port objects (`serial_ports`, `serial_port_open` with options, `serial_port_break`,
  writes and flushes that may stay pending, abort, close, `kiosk`), the scripted serial
  (`fakeSerial.ts`) numbered ports with USB ids, ports held elsewhere, hanging writes and kiosk
  mode, and a story can Stop and Play mid-way (`stop`). The node's promises are jobs on each
  port's queue, the ports taking turns a step at a time as the microtask queue interleaves them
  (recorded: a port let go of flushes, the new one opens, then the old closes). The Choose
  button is recorded as the frame's `actions` and replayed as a press. Decided rather than his
  proposal above: a native run is not a kiosk; `latch run --serial <path>` stands for the click
  (`Net::serial_chosen_up_front`), as it already does for Serial Port and CONDUYT Board, so a
  flow chosen on another machine, or never, still drives the lights the operator named. Kiosk
  adoption is ported and replayed but answers no on a live host. Live: 8N2 at 250,000 baud on the
  `--serial` port, breaks by `set_break`, flush (`tcdrain`) bounded at a second, and Stop's
  blackout goes out as `latch run` ends (a pseudo-terminal test reads the frames and the
  blackout). Needs his DMX interface to check on hardware: Open DMX's break above all.

**C. The window host.** `latch run --window`: winit and a wgpu surface show the Main Output
fullscreen. key-input and pointer read the window (`iMouse` stops being 0); output-window is a
second window. This is the kiosk deliverable, and it's what a Pi would run.
**Done 2026-12-15** (ae389df9 through cd68833c; usage and details in HANDOFF): `--window
[a,b]` and `--fullscreen`; key-input and pointer native (exact replays, 13 sabotages); `iMouse`
from the output pointer; Corner Pin and Mesh Warp handles drag; Output Windows open as their
own windows when named. **Audited 2026-12-16** (an independent read against the TypeScript)
and reworked (0a18624f, 12fd3818): `latch_core::window_host` holds what windows feed the flow,
apart from the `pointer.ts` port; the renderer sees windows only through a `WindowSlot` and takes
`iMouse` from the host each frame; several windows no longer wait on each other's vsync (two
windows ran at 30 fps on Fifo); Escape, fullscreen toggles, double-clicks, the wheel's scale and
"another screen" now match the app; Mesh Warp no longer panics when its grid shrinks under a held
point (d7cffc1b, two new stories). `window.rs` lists the differences left. Left: his hand checks
(mouse, keys, Escape, closing one window, a second screen) and Keep Screen Awake natively (a
power assertion on macOS, `SetThreadExecutionState` on Windows; on Linux it depends on the
compositor, so it waits for the Pi).

**D. The Pi.** Cross-build for aarch64 Linux and run N3's exit test (an IoT flow as one binary)
and a visual flow on the Pi's GPU (Vulkan through Mesa's V3D). Needs his Pi; CI gets the cross-build.
CI's part is done (2026-12-16): the Native Replay (Rust, arm64) job replays every vector on arm64
Linux (Ubuntu 22.04, so the binary's glibc 2.35 is older than Pi OS Bookworm's) and uploads
`latch-linux-arm64`, the `latch` binary with `window` (about 10 MB). The only architecture
difference it met is V8's own: `parseInt` past 2^53 rounds differently on arm64 and x86-64. The
port already followed the machine it runs on; the check now follows the machine a table was
recorded on. What's left is his: the binary on a Pi.

**E. Canvas 2D:** text-overlay (15 flows) and tracking-overlay on tiny-skia with a font
shaper. Chrome's text rasterizer can't be matched pixel for pixel, so the pixel check takes a
tolerance and a by-eye check for text; the logic still replays exactly. Designed 2026-12-16 in
`CANVAS2D_2026-12-16.md` (three layers: the calls a node makes, replayed exactly; the nodes on
`latch_core::canvas`; pixels in a new `latch-canvas` crate, text through fontdb and harfrust,
widths checked against Chrome's), steps E.1–E.5. E.1 and E.2 are done: both nodes are native and
replay exactly. E.3 (the raster), E.4 (text: every `measureText` exact) and E.5 (the renderer
keeps the canvases and uploads them) are done 2026-12-16: with `gpu`, both overlays draw. EEG Classify followed the same day, its own
port on `hackbuild-biosignal`'s core (the Rust the app runs as wasm), and completed
muse-brain-states.

**F. Media in:** image-loader, webcam, webcam-snapshot, video-player. These need the asset
contract (how a native flow finds a file or an asset the app keeps in IndexedDB), and webcam
needs the camera, which raises a macOS permission prompt. Both are approved (2026-12-16).
- image-loader: **done 2026-12-17** (`latch-gfx/src/image_loader.rs`). The recorders' `<img>` is
  scripted (tests/helpers/fakeImage.ts: `imgSrc` logged with its Cross Origin as Chrome reflects
  it, `imageLoad`/`imageFail` scripted, an empty `src` failing before the next frame as Chrome's
  does); its texture is `gfxImage`. Five stories, 464 frames exact, 23 sabotages caught. Live:
  `--assets <dir>` (library ids are `<id>.<ext>` in that folder, as the desktop app keeps them),
  `data:` and `http(s):` pictures decoded with the `image` crate, EXIF-turned; checked through
  `--png` byte for byte. Two app bugs fixed: a picture or asset arriving after Stop made a texture
  nothing frees, and a late asset load deleted the next run's pending entry.
- webcam: **done 2026-12-16 (night)** against a scripted camera (tests/helpers/fakeCamera.ts:
  `camOpen`/`camClose`, each frame's upload `gfxVideo`). The shared camera, the back-off and its
  release are `latch-gfx`'s `Cameras`. **Live camera done 2026-12-16 (late night, ca7c9219):**
  `latch run --features camera` opens real cameras through AVFoundation (macOS; elsewhere still
  none): BGRA frames cropped and scaled to the ask, as Chrome's crop-and-scale (640 × 480 from a
  1280 × 720-only FaceTime camera), the newest uploaded once a frame into the Webcam's texture.
  Checked live on webcam-kaleidoscope (`--png`, `--window`). Not yet: Linux (V4L2) and Windows
  (Media Foundation) backends; opening blocks the frame loop until the first frame (about 1.4 s
  here), where the browser's `getUserMedia` doesn't.
- webcam-snapshot: **done 2026-12-16 (late night)**. fakeCanvas logs a camera's `<video>` drawn
  as its handle (`drawImage(video#n)`), and the read back is noise as any drawn canvas's is. The
  app's 'default' ask was a bug (Chrome refuses `{ exact: 'default' }` for video; measured), fixed
  here as Webcam does it. It keeps the TypeScript's other quirks: an absent device (undefined)
  reopens the camera every frame (`state.deviceId` is null), and an edge while refused is taken
  once a camera opens. Live, the renderer draws a camera's newest frame for `video#n`, the
  opening frame included (since 2026-12-17: the frame the camera opens in drew nothing before).

**G. Audio (N6):** how it is built, step by step: `N6_AUDIO_2026-12-17.md`.
- the bellows-theory timing nodes first. **Done 2026-12-16** (cc7174ff): the C++ bellows is the
  DSP only, so bellowsjs 0.5.2's theory (TypeScript) is ported as `latch-nodes-pure`'s `bellows`
  module, one file per source file, and the eight nodes (scale-quantize, chord, progression,
  arpeggiator, melody-walk, cellular-rhythm, chord-detect, lsystem-melody) replay their stories
  exactly, 8/8 sabotages caught. On the way the grid learned to record what a node does after
  it throws (b1787341);
- then cpal and audio-output, bellows-reverb and bellows-instrument (the 34, 18 and 13 flows).
  **Found 2026-12-16, before starting:** the app ships bellowsjs 0.5.2, whose DSP is TypeScript
  (the C++ was the opt-in bellows-wasm package, which LATCH doesn't use). bellowsjs 1.0.0
  (2026-12-11) boots on the C++ kernel as wasm by default, built in double so it plays the
  TypeScript's samples bit for bit. Native FFI to that C++ matches the app only once the app is
  on 1.0.0, and the npm package ships no C++, so the native build needs the sources from the
  bellowsjs repo at the tag. Both are his (§4, 10). Proposed: the app on 1.0.0 on this branch
  (its API is unchanged, by its own plan; the theory nodes' vectors re-recorded to show nothing
  moved), the C++ vendored at `v1.0.0` under `native/third_party/bellows` (or a submodule), then
  the kernel (`bw_k_*`) through FFI checked against bellows.wasm in Node, then cpal.

**H. 3D:** decision 3, then the scene/camera/render trio (28 flows).

**I. AI (N7):** ort with ONNX exports; endpoint LLM nodes are HTTP and come first. MediaPipe has
no light native route, so its nodes may stay in the browser.
- I.1, the endpoint path: **done 2026-12-16.** LLM and LLM → JSON are native (`latch_net::chat`,
  `latch_code::llm_json`), replayed exactly (915 and 942 cases); their Engine's "This GPU" and
  "Chrome's built-in" answer as a browser without WebGPU or the Prompt API. The live host runs AI
  Endpoint connections from `--connections` with the app's own chat code in QuickJS
  (`latch_code::ai_endpoint`, over `latch_net::live_chat`), replayed against the adapter's
  recorded replies (`_adapters/ai-endpoint.json`) and run end to end against a streaming server
  (`live_ai_endpoint.rs`). Not done: a picture sent to an endpoint (LLM's Image input; needs a
  JPEG encoder, as `canvas.toDataURL('image/jpeg')` makes), Image Captioning and Vision-Language
  on an endpoint (their `ask`), and Character Chat's Remember (its memory is IndexedDB and an
  embedding model). Character Chat itself is native (2026-12-19 night, on his `character` crate).
- Agent edits the flow it sits in and asks the person before each change: it belongs to the
  editor, so it is a browser-only candidate (with the others in the browser-only proposal).
- Next in I: the in-page models (text-generation completes llm-poem) need ort and the ONNX
  exports, and the model cache is part of the asset contract (his, §4).

**J. The small remainder:**
- data parsers: csv, xml and yaml done 2026-12-16 (the app's formats.ts and its libraries in
  QuickJS, `latch_code::formats`); html-select done 2026-12-16 (`latch-html`: html5ever and
  Servo's `selectors`, checked against a table recorded in Chrome, `native/defs/html-select.json`,
  since happy-dom isn't Chrome; constraint validation not ported); store;
- scene-morph: done 2026-12-16 (`latch_nodes_pure::data::scene_morph` on `latch_core::scenes`).
  The engine now keeps the flow as the editor's store holds it (`latch_core::store`: every write
  to node data in it), rebuilds mid-frame after a write to a Subflow or Replicator node as the
  editor's watcher does, and takes `Request`s from nodes (overrides on any node, data writes);
  what a scene may set is the app's (`native/defs/scene-trust.json`). Recorded by
  `native/flows/scenes.latch` and `scenes-subflows.latch`; no shipped flow uses it;
- retrieve and vector-memory: done 2026-12-16 (`latch_nodes_pure::ai`, on a port of V8's sort,
  `latch_value::sort`);
- format-number and array-sort: done 2026-12-16 (night) on ICU4X (`latch-intl`), his ICU call taken
  as recommended; completes github-stars;
- clock with sun times: done 2026-12-16, on `Date`'s local time in any zone
  (`latch_value::date`, `latch_core::TimeZone` on jiff, checked against V8 in 16 zones) and a port
  of suncalc's sunrise and sunset (`latch_nodes_pure::sun`, exact on 15,732 days and places);
  completes light-painter;
- schedule: done 2026-12-16 (`latch_code::schedule`): times and sun events in Rust, cron patterns
  through the app's cron.ts and croner in QuickJS on a `Date` in the frame's zone (`clock.js`,
  which the code nodes use too); checked in eight zones around their 2026 clock changes;
- midi-file nodes: done 2026-12-17 (`latch_net::midi::{song, file_player, file_recorder}` on a port
  of bellows' MIDI file reader and writer, `latch_nodes_pure::bellows::midifile`), with `--out`
  and library adds;
- file-open and file-save: done 2026-12-17 (`latch_nodes_pure::file_access`, a port of
  `services/files/fileAccess.ts`), with `--pick <node>=<path>`: File Open reads the file, Save
  File writes it in place as Chrome does (a `.crswap` moved over it); Save File without a pick
  downloads (`--out`);
- thermal-printer: done 2026-12-16 (`latch_net::ble::printer`). Its bytes are checked against
  `native/defs/printer-jobs.json`, which the app writes; the node replays exactly on fake printers
  of every language (pauses, a slow link, a drop mid-print, refused writes and reads), its picture
  composed on `latch-canvas` as Chrome's canvas composes it (§4, 11). Needs a printer to check
  against (§4, 7);
- console: done 2026-12-16 (`latch_nodes_pure::debug`): prints through the host (`Net::console_log`,
  stderr natively; the recorders log `printToConsole` from `services/debugPrint.ts`);
- graph and equalizer (stdout, or browser-only);
- record-video/audio and the ffmpeg nodes (system ffmpeg, or browser-only);
- opencv (link OpenCV natively for identity, or browser-only);
- clasp-video (needs an encoder).

**K. N5 split flows and N8 serverless.**

## 4. What's his

All of it, ordered by what each unblocks and with a recommendation each, is gathered in
`DECISIONS_2026-12-16.md`.

1. ~~Decision 3: the 3D route~~: three.c from his fork, taken 2026-12-18; it draws on latch-gfx's
   device (`latch-three`), N9 steps 1 and 2.
2. ICU, for format-number and array-sort.
3. ~~The asset contract~~: accepted 2026-12-16; `--assets`, `--out` and `--pick` built
   2026-12-17, `--store` to come. Export with files (on `main`) is still his.
4. ~~Camera access on this Mac for the webcam work~~: allowed 2026-12-16; the live camera is in.
5. CI: libdbus and libudev for a clippy job over `ble`, `gamepad` and `hid`; lavapipe, so the pixel check
   runs in CI.
6. The sin-free hash for Film Grain and Watercolor (a change on `main`; their look shifts
   slightly).
7. The hardware checks (BLE, gamepads, and a Stream Deck: `latch run --stream-deck any` in a
   `latch` built with `--features hid`) and a Pi to run on.
8. The browser-only list: the proposal is `BROWSER_ONLY_2026-12-16.md`.
9. PRs #34, #35 and #36.
10. Audio (G): moving the app to bellowsjs 1.0.0 (the C++ kernel as wasm), and how the native
    build gets bellows' C++ (vendored at the tag, or a submodule); with them, route B's first
    step can start. Route A or B itself is still the rework plan's decision 2.
11. ~~Thermal Printer's pixels.~~ Decided 2026-12-16: native, "shouldn't have to be browser
    only". The recorders read a drawn canvas back as noise named by the read (`gfxCanvasRead`),
    so a print's bytes replay exactly; the pixels come from `latch-canvas`, checked against
    Chrome's (`native/defs/canvas-pixels/printer-*`): every picture drawn in within 1 of Chrome's
    (smoothing measured: bicubic when grown at 'high', bilinear otherwise, no mipmaps), its text
    13–15% lighter, as all glyph edges are (CANVAS2D_2026-12-16.md).
