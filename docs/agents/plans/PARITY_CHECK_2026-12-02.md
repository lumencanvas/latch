# Parity check and new hackbuild packages (2026-12-02)

Maintainer: "look for any new stuff to incorporate to plan. also check plan. check if we have closed
gaps on where we were in terms of parity or exceeding Node-RED, Max and TouchDesigner."

Checked against the code on `release-1.11` (384 nodes, 22 categories) and npm (47 `@hackbuild/*`
packages). Claims below are about features present in LATCH, not about performance; per the strategy
docs, don't overclaim against native tools (LATCH's case is access, openness and durability).

## 1. The November gap list (parity plan §1, "Confirmed gaps"): status

| Gap (2026-11-29) | Now |
|---|---|
| Feedback, frame delay | **Closed**: `feedback`, `frame-delay` |
| Crop, tile, mirror, levels, luma key, lens, emboss, glow, more blend modes | **Closed**: 17 `image-fx-*`, `blend` |
| LUT | **Open** (small): no `.cube` loader; `color-correction` and `image-fx-color-map` cover grading by hand |
| MediaRecorder, recording video/audio/frames | **Closed**: `record-video` (incl. PNG sequence), `record-audio`, Main Output record |
| Fullscreen, output windows, perform mode, projection mapping | **Closed**: `output-window`, perform mode, `corner-pin`, `mesh-warp`, `edge-blend` |
| Mouse, touch, pen, phone motion, screen capture, clock, location | **Closed**: `pointer`, `device-motion`, `screen-capture`, `clock`, `location` |
| Presets, scenes, persistent store | **Closed**: presets and scenes, `scene-morph`, `store` |
| MIDI files, MIDI learn, richer MIDI | **Closed**: `midi-file-player/recorder`, `midi-clock`, learn + key mapping + Mappings panel |
| Looper, mixer, 3D panner, noise, SFZ, LUFS, key detection, timbre, pattern language, per-sample code | **Closed**: `looper`, `mixer`, `panner-3d`, `audio-noise`, `sfz-instrument`, `loudness`, `key-detect`, `audio-features` (MFCC), `note-pattern`, `audio-code` |
| CSV, XML, YAML, split/join/batch, file open/save, scheduler, catch errors | **Closed**: all as nodes (`schedule` = cron + sun times) |
| glTF animations, post FX, HDRI, tone mapping, particles, text, lines, picking | **Closed**: `clip-player`, render-3d effects + tone mapping, `environment-3d`, `particles-3d`, `text-3d`, `line-3d`, `pick-3d` |
| Physics engine, splats, point clouds | **Open**: parity 5.11 (Rapier), 5.10 (Spark), 5.9 (`depth-mesh-3d`) |
| Subflows don't run; timeline; replicator | **Closed**: subflow runtime, `timeline`, `replicator` |

Also added since, not on that list: the standalone player (share a flow as a link), characters
(Avatar, Alive, Lip Sync, Face → Avatar, Look At, Reach), Duck (sidechain), CONDUYT boards, Stream
Deck, FFmpeg.

## 2. Against each tool

**Node-RED.** The in-browser flow vocabulary is at parity: triggers and intervals (`inject`),
`schedule` (cron), `function`/`expression`/`template`, routing and switching, `value-delay`,
`debounce`/`throttle` (delay, rate limit), split/join/batch, CSV/JSON/XML/YAML, HTTP request, MQTT,
WebSocket, `catch-errors`, file in/out, `store` (context), send/receive (link nodes), subflows, a
dashboard (Control Panel), self-documenting nodes (info, tips, live values on every node).
**Still behind:** anything server-side (HTTP endpoints, TCP/UDP, exec, email: impossible in a tab;
8.6 desktop native would add some), an always-on headless runtime (kiosk, decision 9), and Node-RED's
community library (no third-party node ecosystem; the custom-node compiler isn't wired).

**Max/MSP.** Audio and control are close: mixer, looper, sampler/SFZ, granular, bellows synthesis
and voices, Audio Code (≈ gen~ per-sample code), analysis (pitch, beat, key, features, loudness),
full MIDI (clock, files, learn), Note Pattern, presets/scenes (≈ pattrstorage), timeline, Replicator
(≈ poly~ copies), shaders and image FX (≈ Jitter). **Still behind:** multichannel (MC) audio, a
sample-accurate event scheduler, an externals SDK and ecosystem, plug-in hosting (won't), RNBO-style
export, Max for Live. **Ahead:** zero-install, share-by-link player, in-browser ML, web hardware
(BLE, Serial, HID, MIDI), characters.

**TouchDesigner.** TOP-style image processing, CHOP-style signals, timeline, Replicator, output
windows with projection mapping and edge blending, perform mode, instancing and particles are in.
**Still behind:** a procedural geometry pipeline (SOP-like deform/noise/boolean), physics (5.11),
point clouds and depth to mesh (5.9), splats (5.10), WebXR (5.12), depth cameras, NDI/Spout/Syphon
(8.6, desktop only), Python scripting (won't; JavaScript instead), and raw GPU throughput and
multi-4K output (won't claim). **Ahead:** browser sharing, in-tab AI models, characters and face
puppeteering, agent access (WebMCP), web hardware.

**In short:** the gap list the parity plan started from is closed except physics, splats, depth
mesh, WebXR and LUTs. What separates LATCH from each tool now is platform, not node vocabulary:
server I/O and an ecosystem (Node-RED), multichannel audio and externals (Max), geometry, physics and
native video I/O (TouchDesigner).

## 3. Open in the plan of record

| Item | Status |
|---|---|
| 6.6 Clips on avatars (`@hackbuild/retarget`, now 0.3.1) | next; unblocked (every avatar has the normalized skeleton) |
| 6.7 Body → Avatar | after the pose-solver spike |
| 5.9 Depth to 3D, 5.10 Splats, 5.11 Physics, 5.12 WebXR | open, 3D track |
| Phase 7 AI: 7.1 text to image, 7.2 stems, 7.3 audio to MIDI, 7.4 segment everything (FastSAM; `segment-anything` exists), 7.5 Kokoro voices, 7.6 LLM → JSON, 7.7 character cards, 7.8 agent, 7.9 chat backends, 7.10 EEG classifier (`muse-eeg` exists) | open, 1.12 |
| 8.5 Control from anywhere (exposed controls over CLASP), 8.6 desktop native | open |
| 4.6 Show control via the CLASP bridge | skipped by the maintainer |
| Maintenance: pinia/router/`@lucide/vue`, TS 6; Electron auto-update | open |
| Small: LUT (`.cube`) node | new, S |

## 4. New `@hackbuild` packages not in any plan, and where they'd fit

| Package | What it is | Fit | Proposed |
|---|---|---|---|
| **live2d** 0.4.0 | Live2D Cubism models: motions, expressions, physics, blink, breath, look, lip sync, own WebGL renderer | **High**: the 2D VTuber half of Characters; Face → Avatar, Lip Sync and Alive could drive it | `live2d-avatar` node in Characters. **Needs the maintainer:** Cubism Core loads from cubism.live2d.com at run time under Live2D's own (non-open) licence |
| **act** 0.1.3 | Mood, gesture and posture tags in spoken text (`[wave]`, `[happy]`) fire when the voice reaches them; a grammar for constrained decoding | **High**: Talking Head gestures; an LLM writes tagged lines, Speak says them, the avatar acts on cue | `speech-actions` node (text → clean text + cue triggers), 6.x/7.7 |
| **audio-dsp** 0.1.2 | wasm DSP: VAD gate, spectral subtraction (noise reduction), limiter, resampling, STFT, onsets, tempo and grid fit; WAV/MIDI/SRT/VTT/LRC writers | Medium: a Noise Reduction / Voice Gate node; subtitle export for Speech Recognition | 3.x audio follow-up, S–M each |
| **converse** 0.1.3 | Conversation core over a streaming chat engine: history hygiene, stop/redo/edit, memory | Medium: the state behind 7.9 chat backends and 7.7 characters | use inside 7.7/7.9 rather than a node of its own |
| **motion-match** 0.1.3 | Motion matching over a clip database with inertialized transitions | Medium: a character that walks where a gamepad points (3D & games) | after 6.6, with **mover** |
| **mover** 0.2.3 | Capsule mover, step up, steering, grid path planning | Medium: characters walking a set; pairs with motion-match | after 6.6 |
| **gait** 0.1.4 | Procedural legged locomotion (quadrupeds), tail and ear motion | Low–medium: creatures | later, 3D & games |
| **drives** 0.1.5 | Homeostatic drives, choice with a "why", cue learning, body clock | Low–medium: autonomous characters for installations | later, as an "Agent mood" layer of 7.8 |
| **bake** 0.1.2 | GLB optimize, clip packs, asset lock file with licence and SHA-256 | Low: an "Optimize model" action on 3D Model/Avatar | later |
| **humanoid** 0.8.0 | MuJoCo physics humanoid (robot), loaded at run time | Low now: pairs with the existing `vla` node; heavy | defer |
| **senses** 0.1.5 | Saliency, looming, odour/trail perception for simulated animals | Low | skip |
| **motion-net** 0.2.4 | Motion network runtime | **Skip**: loads CC BY-NC weights (not for a free tool that people perform with commercially) |
| ai-views, agents-views, motion-views | Views bound to hackbuild-ui | Not applicable: LATCH has its own UI |
| scenario | Puppeteer sim runner | Not applicable (test tooling) |

Already planned and current on npm: avatar, presence, lipsync, ik, retarget, rig, environment,
cameras, imagegen, stems, notes, vision, speak, listen, transcribe, structured, character, memory,
embed, chat, agent, biosignal, depth-mesh, media, models, weights, ai-env, organic, devices.

Recommended order: 6.6 → `speech-actions` (act) with the Talking Head example → 6.7 spike → Live2D
(on the maintainer's licence call) → Phase 7 as planned; LUT node opportunistically.
