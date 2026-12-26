# Which nodes stay in the browser: a proposal (2026-12-16)

`RUST_REMAINING_2026-12-15.md` §2 defines "done" for the rework: every node either runs natively
or is marked browser-only with a reason, and every shipped flow either runs natively or runs split
(a native core with a browser face, joined by CLASP). The list is his to decide. This document
proposes one. It was written after the window host (batch C) settled what a native host can stand
in for.

Measured at 12fd3818: 220 of 408 node files are native; 21 of the 107 shipped flows run fully
native.

*Status 2026-12-20: 367 of 408 native, 79 of 111 flows. Of §1, xr-input (as outside a session)
and mouth-calibrate are native now; of §2, all but texture-display. Still his call on the list.
`native/unported.json` tracks every node not yet native and what it waits on.*

## The rule proposed

*His word on the Thermal Printer (2026-12-16), "do the thing that makes this possible to do,
shouldn't have to be browser only", is read here as leaning the same way in general: where a
native route exists at a bounded cost, take it, and keep browser-only for what is the browser
itself. That reading is ours, not his ruling on the list.*

A node is **browser-only** when what it is for is the browser itself: a browser API with nothing
like it on a kiosk or a Pi (WebXR, a phone's sensors, the share picker), the editor (it edits the
flow, or calibrates in the editor), or a web runtime that no native build will match. Being hard
to port doesn't make a node browser-only, and neither does needing a decision. Those nodes appear
below under the decision they wait for.

A flow with a browser-only node runs **split**. N5's planner puts that node in the browser and
everything else natively.

## 1. Browser-only (7)

| Node | Why |
|---|---|
| xr-input | WebXR: the headset's browser is the runtime. |
| device-motion | A phone's motion sensors, through the browser. A kiosk has none; a Pi with an IMU reads it over serial or I²C, which is already native. |
| location | The browser's location provider (Wi-Fi positioning). A Pi has none, and a fixed installation knows where it is (a constant). |
| screen-capture | The browser's share picker (`getDisplayMedia`). It serves a desktop session, not a kiosk. A native capture would need ScreenCaptureKit or PipeWire and their permission flows. |
| emulator | EmulatorJS: its cores and its UI are the web build. |
| agent | It edits the open flow in the editor and asks before each change. |
| mouth-calibrate | An interactive calibration in the editor, on MediaPipe's face tracking. |

## 2. Editor faces (3): native no-ops, proposed

texture-display, graph and equalizer have no outputs: their only effect is what they draw in the
node's body in the editor. A kiosk has no editor. Proposal: natively they run and do nothing, so a
flow that uses them for a look while editing still runs headless. In a split flow, the face shows
them. (console is native since 2026-12-16: natively it prints to stderr. graph is native since
2026-12-16 too, exactly: its `_point` outputs, which only its view reads, as Monitor's and
Oscilloscope's are. texture-display was tried that night and held back: where its input is a texture its
`_display` is a DOM canvas, which a recording can't keep, so a quarter of its cases went
unchecked.)

## 3. Waiting on his decisions (87 nodes)

Each group's recommendation comes first; the counts say how many shipped flows the group touches.

**Decision 3, the 3D route (43: the 33 3D nodes and 10 character nodes; touches 31 flows).**
The character nodes (avatar, avatar-face/-motion/-pose/-presence, live2d, lip-sync, look-at,
reach, speech-actions) drive the VRM avatars in three and the Live2D web runtime. They follow
decision 3. Live2D natively would also mean the Cubism SDK for Native and its licence.
Recommendation: browser-only until decision 3; then revisit avatars with the 3D route, and
Live2D on its licence.

**MediaPipe (8: the 7 mediapipe-* nodes and bellows-mouth-voice; touches 17 flows).** MediaPipe
Tasks runs in the browser as wasm and WebGL. Native MediaPipe is a Bazel-built C++ tree with no
light route, and no Rust binding is maintained. Recommendation: browser-only. The browser face
sends landmarks over CLASP, which is the split-flow case N5 was planned for.

**The asset contract (14; touches 31 flows, more than any other group):**
- files: file-open, file-save, midi-file-player, midi-file-recorder, image-loader, video-player,
  audio-player, sfz-instrument, bellows-soundfont, and image-fx-lut's library `.cube` files
  (LUT FX itself is native since 2026-12-16: its looks, `.cube` files by URL, and the library
  lookup, which a native host answers "not there" until the contract says where files live).
  **Image Loader, MIDI File Player and Recorder, File Open and Save File (2026-12-17) are
  native**, through `--assets`, `--out` and `--pick`;
- PNG bytes: snapshot and texture-to-data. **Decided 2026-12-16: the pixels are the contract;
  both are native** (texture-to-data on 2026-12-17's count);
- camera: webcam and webcam-snapshot. **He allowed the prompt; both are native**, with a live
  camera on macOS (`--features camera`).

Recommendation: settle the contract next. It is the largest unblocker after 3D.

**Encoders (9: record-audio, record-video, clasp-video-send/-receive, the 5 ffmpeg nodes;
touches 1 flow).** Recommendation: native through ffmpeg. The ffmpeg nodes are ffmpeg.wasm, so
the same library natively keeps their behaviour. The open question is a system ffmpeg or a
bundled one. Recording writes the app's containers (WebM), but encoded bytes will differ.

**OpenCV (9 cv-* nodes; touches 5 flows).** opencv.js is OpenCV's own C++ compiled to wasm, so
OpenCV linked natively at the same version can match it. Recommendation: native, pinned to the
app's opencv.js version, if he accepts the dependency (it is large, and Linux CI needs it).

**ICU (2: array-sort, format-number; touches 1 flow).** As already planned.

**text-to-speech (1).** It uses the system's voice (Web Speech) or Kokoro (GPL, opt-in, from the
CDN). System voices differ by OS anyway. Recommendation: browser-only. bellows-speak is the
native voice.

**audio-code (1).** Its user's JavaScript runs per sample in an AudioWorklet. Natively that would
be QuickJS at 48 kHz: workable on a desktop, doubtful on a Pi. Recommendation: native with
QuickJS behind a frame-time budget that reports overruns; browser-only if he would rather not.

## 4. Native, planned (91 when proposed; the 28 struck through are native since)

| Batch | Nodes |
|---|---|
| B.2 | ~~dmx-out~~ (native 2026-12-16) |
| A-like | ~~blob-track~~ (native 2026-12-16) |
| E | ~~text-overlay, tracking-overlay~~ (native 2026-12-16) |
| G / N6 | 44 audio nodes (all but the 8 placed elsewhere here), audio-input (cpal), ~~the 8 bellows-theory timing nodes~~ (native 2026-12-16) |
| I first | ~~llm, llm-json~~ (native 2026-12-16) and character-chat through their endpoint backend (Ollama, llama-server, a hosted API: HTTP, already native). Natively, their WebLLM and Chrome built-in backends report themselves unavailable. |
| I / N7 | through ort: depth-estimation, feature-extraction, image-captioning, image-classification, object-detection(-live, -yolo), segment-anything, segment-everything, sentiment-analysis, text-generation, text-transformation, text-to-image, vla, speech-recognition, stem-split, audio-to-midi |
| J | ~~csv, xml, yaml~~ (native 2026-12-16), ~~html-select~~ (native 2026-12-16), ~~store~~ (native 2026-12-16; its table is a host call, kept in memory by a live host until the files call), ~~scene-morph~~ (native 2026-12-16), ~~schedule~~ and ~~clock~~ (native 2026-12-16), ~~console~~ (native 2026-12-16), ~~retrieve and vector-memory~~ (native 2026-12-16), ~~eeg-classify~~ (native 2026-12-16), ~~thermal-printer~~ (native 2026-12-16), ~~stream-deck~~ (native 2026-12-16: the decks are host calls; a live host has none until a hidapi adapter, which needs his deck to check) |

## 5. What it means for the shipped flows

Under this proposal, the 107 shipped flows fell out as follows when it was written (25 run natively now: RUST_REMAINING §1 lists them):

| Count | Flows |
|---|---|
| 21 | native now |
| 25 | native once the planned ports land |
| 18 | split: they have a browser-only or MediaPipe node |
| 20 | wait on decision 3 |
| 11 | wait on the asset contract |
| 5 | wait on the asset contract and OpenCV |
| 3 | wait on the asset contract and decision 3 |
| 1 each | audio-code; the asset contract and encoders; decision 3 and text-to-speech; ICU |

The split flows: inventory-of-a-room, face-glitch, hand-tracking, vr-knock-over, mirror-me,
live2d-face-puppet, live2d-hears-you, voice-costume, clap-on-clap-off, whistle-lift,
quiet-when-we-talk, what-the-room-hears, air-harp, face-choir, skeleton-hud, mouth-voice,
mouth-voice-calibrated, hand-3d.

How the flows were classified: each flow's node types (`flowSnippets`, as
`tests/unit/vectors/coverage.test.ts` reads them) against `native/ported.json`, with the
groups above.

## 6. How the mark would work, once he agrees

- The node definition gets `browserOnly?: string`, the reason. It is generated into
  `native/defs/nodes.json` with the rest.
- `latch check` reports "browser-only: <reason>" instead of "not ported yet", and `latch run`
  refuses such a flow with a hint to run it split. N5's planner reads the same field.
- Editor faces get native no-op nodes, so they are not marked.

Nothing here is built until he agrees to the list.
