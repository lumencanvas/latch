# The Rust core everywhere: the plan (2026-12-25)

The goal: every LATCH flow runs on the Rust core, in the browser, the desktop app and headless,
while a node written in TypeScript still works anywhere, beside Rust ones. Today the browser
runs 140 of 408 types in Rust (`native/browser-types.json`), `latch run` runs 407 natively,
and neither the web deploy nor the desktop app ships the core.

His decisions today: **keep Mocari** (native Live2D stays on the vendored copy); **the phone
remote uses the public relay** (relay.clasp.to); **the docs site lives at latch.design/docs**.

## 1. The hosts we already have, and what they give the browser

Every Rust node reaches the outside world through one interface: `Net`
(`latch-core/src/net.rs`, 140 calls), with `Gfx` (`gfx.rs`), the 2D canvas's ops (`canvas.rs`)
and seven service hosts (`host.rs`: AI, MediaPipe, Live2D, FFmpeg, recorder, video, emulator).
That interface was written from what the TypeScript nodes call in the browser, call for call,
because the recordings captured those calls:

- `fetch`, `getUserMedia`, a BLE characteristic's `writeValue`, `output.send` on a MIDI port;
- `audio_new("Gain")` and `audio_connect` are Tone's and Web Audio's calls, as `fakeAudio.ts` logs them;
- `Gfx::compile_shader` and `render` are `ThreeShaderRenderer`'s;
- the canvas ops are `CanvasRenderingContext2D`'s, as `fakeCanvas.ts` checks them;
- `ai_infer` is the AI worker's message.

So the browser needs one more implementation of each interface, and most methods are one line:
call the service the TypeScript node calls. What exists and is reused:

| Part | Reused in the browser? |
|---|---|
| The interfaces (`Net`, `Gfx`, the service hosts) | As they are |
| ~400 node executors in Rust | As they are. Checked today: latch-net, latch-gfx, latch-three, latch-physics, latch-canvas, latch-html, latch-intl and latch-voice all build for wasm32 with their native backends off (those are already features: `live`, `ble`, `gpu`). Only latch-audio (bellows' C++, which the browser has as bellowsjs anyway) and latch-code (QuickJS's C) don't. |
| The native backends (`LiveNet`: tokio, btleplug, midir; `latch-host-*`: ONNX, MediaPipe C++, FFmpeg, libretro; wgpu, three.c) | No: the browser has its own, in the TypeScript services |
| The TypeScript services (`ThreeShaderRenderer`, the BLE device manager, connections adapters, the AI and MediaPipe workers, Tone/bellows) | Yes: they become what the browser host calls |
| The test fakes (`tests/helpers/fake*.ts`) | Yes: they implement the TypeScript side of every call, so a browser host pointed at them must log exactly what the TypeScript node logged. That's the browser host's parity check, for free. |

**This corrects what I said earlier about textures.** A Rust visual node never holds GPU memory;
it asks the host to render, as a TypeScript node asks `ThreeShaderRenderer`. In the browser it
asks the same renderer, so textures stay handles in the same WebGL context and nothing is copied.
The one larger piece is 3D. Rust's 3D nodes build a scene description (`latch-core/src/three`);
natively `latch-three/src/builder.rs` turns it into three.c objects. The browser host needs the
same builder in TypeScript, onto three.js.

## 2. Speed and efficiency, measured

**Setup:** this MacBook. The engines ran under vitest (Node 24's V8, the same engine as Chrome)
and `latch run --release`. The flows were synthetic, built only from types the browser runs in
Rust: one `time` node feeding lanes of trig → map-range → smooth → add.

**Per-frame time:**

| Nodes | TypeScript engine | Rust core in the browser | Same, without the editor's per-node store updates (TS / Rust) | Native `latch run` |
|---|---|---|---|---|
| 21 | 0.76 ms | 0.24 ms | 0.32 / 0.10 ms | 0.016 ms |
| 201 | 3.7–4.5 ms | 1.4–2.1 ms | 2.7 / 0.6 ms | 0.15 ms |
| 2001 | 79 ms | 71 ms | 32 / 6.6 ms | 1.2 ms |

**Where a 201-node frame's time goes** (profiled):

| Engine | Total | Running the nodes | Copying outputs into the editor's store |
|---|---|---|---|
| Rust core in the browser | 1.44 ms | 0.14 ms | 1.26 ms |
| TypeScript engine | 3.7 ms | about 2.5 ms | 1.1 ms |

**What that means:**

1. **Running nodes, Rust is about 15–20× faster than the TypeScript executors.** In wasm and
   natively alike (0.14–0.15 ms for 201 nodes).
2. **Today that shows as only 2–3× per frame**, because both engines spend most of a frame
   copying every node's outputs into the editor's reactive store, every frame, whether or not
   anything shows them. At 2,000 nodes that copying is 90% of the core's frame, and it grows
   faster than the node count. Fixing it (phase 0) helps both engines and lets the core's gain show.
3. **Mixing costs.** Each TypeScript node in the middle of a core frame is a round trip
   (hand the inputs out, await the executor, take the outputs back). With one node in four on
   the page, the core ran no faster than the TypeScript engine. Moving the host-backed nodes in
   (phase 1) is what makes the core pay off on real flows, most of which have a camera, a shader
   or a sound in them.
4. **For a typical 20–50-node flow the engine is 1 ms of a 16.7 ms frame either way.** Such a flow
   spends its frame in WebGL, Web Audio and model inference, and those stay the browser's own
   libraries. So in the browser most people won't see more frames per second. The gains are:
   - big flows: hundreds of nodes, Replicator copies, subflows;
   - less JavaScript garbage per frame, which should mean fewer stutters (expected, not
     measured yet);
   - one implementation instead of two.
5. **Native:**
   - the runner uses **13 MB of memory for a 21-node flow and 21 MB for 2,001** (the browser
     app wasn't measured; it carries Chromium);
   - it starts a flow in 10–160 ms;
   - it runs where a browser can't: headless, on a Pi, as a service.

   Its own GPU (wgpu on Metal), ONNX Runtime (Core ML, CUDA) and FFmpeg are where its media
   speed would come from; those weren't measured against Chrome here.
6. **Download:** the browser core is 2.2 MB today. Adding the remaining executors adds no
   renderer (the host uses the page's), so the growth is the executors themselves and ICU data.
   Measure it in 1a; budget 4 MB compressed, fetched once and cached.

## 3. The end state

- **One runner.**
  - In the browser and the desktop editor, the Rust core (wasm) runs every built-in node; the
    page supplies the hosts.
  - Headless, on a Pi and in an exported standalone, `latch` runs the same core with the native
    hosts.
- **TypeScript nodes stay first-class.**
  - A custom node is still `defineNode` and an executor. In the browser the core calls it
    mid-frame, as it calls the 268 page types today.
  - On desktop, `latch run --nodes` runs it in QuickJS (`native/examples/custom-nodes`).
  - A Rust custom node is a wasm executor (`latch-node-sdk`), and the two mix in one flow.
  - The cost of a TypeScript node (one round trip a frame) is documented.
- **One behaviour per node.** Once a node runs on the core everywhere, its Rust is the
  behaviour. The recordings become checked-in golden files that the Rust tests replay, and the
  TypeScript executor goes. See §5.

## 4. Phases

Sizes are relative: S is a session, M a few, L a week or more of sessions.

### Phase 0: ship it and stop wasting the frame (S–M)

1. **Build the core in the web deploy and the desktop builds.**
   - Netlify: build the wasm in GitHub Actions and deploy from there, or add rustup and
     wasm-pack to the Netlify build.
   - `release.yml`: the same, for Electron.

   Until this lands nobody runs the core outside `npm run dev`.
2. **The editor reads outputs instead of being sent them.**
   - The store holds a version number per node.
   - The node cards and inspectors on screen ask the engine for their node's outputs, at most
     once per displayed frame.
   - On the core, `core.outputs(id)` is already that call; the TypeScript engine has its
     `nodeOutputs` map.
   - Expected from the numbers above: a 201-node frame from 1.4 ms to about 0.3 ms on the core,
     and from 3.7 to 2.7 ms on the TypeScript engine.
3. **A synchronous TypeScript node skips the `await`.** Today every page call awaits, even an
   executor that returned plain outputs. Then measure the cost of one crossing again.
4. **Commit the benchmark** (`npm run bench`: these flows on both engines, and `latch run`), so
   each phase shows its effect.

### Phase 1: the browser host, group by group (L overall)

`latch-wasm` gets `PageHost`, implementing `Net`, `Gfx` and the service hosts by calling one JS
object the HybridEngine passes in. That object calls the app's services.

For each group:
- add its types to `Core.types()`, and `browser-types.json` moves in review;
- replay its node vectors and the flow recordings through the browser host against the test
  fakes; they must match exactly;
- check the gallery flows that use it in Chrome.

| Step | Group | Types | Host work | Size |
|---|---|---|---|---|
| 1a | Plumbing: fetch, files, assets, IndexedDB store, localStorage, console, timers; the 7 pure types still outside (Array Sort, Format Number, CSV, XML, YAML, HTML Select, Schedule) | ~15 | The `PageHost` skeleton; measure wasm size | M |
| 1b | Page inputs: pointer, keys, gamepad, motion, location, file open, XR input, camera list | ~12 | Event queues the core drains each frame | S |
| 1c | Connectivity: connections (MQTT, WebSocket, HTTP), sockets, OSC, MIDI, serial, BLE, Stream Deck, CONDUYT, CLASP | ~45 | Forward to the connections adapters, the BLE device manager, Web MIDI/Serial/HID. **CLASP becomes one client**: Rust's, over the page's WebSocket. Splits latch-net into executors and the `live` backend, which the audit asked for anyway | M–L |
| 1d | Visual and 2D: shaders, effects, canvas, video, camera, images, output windows | ~60 | `Gfx` → `ThreeShaderRenderer`; canvas ops → a real 2D context; video/camera handles stay the page's | M |
| 1e | 3D and characters | ~45 | The three.js builder (the TypeScript twin of `latch-three/builder.rs`); physics on the core's Rapier, so the app's Rapier JS can go | L |
| 1f | Audio | ~52 | Forward the audio graph calls to Tone, Web Audio and bellowsjs, as `fakeAudio.ts` logs them | M |
| 1g | AI, MediaPipe, OpenCV, FFmpeg, recorder, Live2D, emulator | ~45 | Forward to the existing workers and services; frames go as video/canvas handles, not pixels | M |
| 1h | Code: Function, Expression, Audio Code | ~5 | The page runs the code with its own JavaScript, as the TypeScript nodes do now. QuickJS stays native-only | S |

Order: 1a and 1b first (cheap, and they make most "math + inputs" flows all-Rust), then 1d
(the most common heavy nodes), 1c, 1f, 1g, 1e, 1h.

### Phase 2: the flip (M, per category)

When a category runs on the core in both places:
1. its recordings are frozen as golden files;
2. its TypeScript executors are deleted;
3. a behaviour change is made in Rust, and the golden files are re-recorded from Rust after a
   human review of the diff.

The definitions stay TypeScript, the one source of each node's ports and controls, and the
docs and the editor read them. `ExecutionEngine` shrinks to what runs page nodes: custom nodes
and the TypeScript fallback, if one is kept (decision 2 below).

### Phase 3: desktop (M)

- The Electron editor runs the wasm core, as the web app does: one code path for editing.
- The app bundles `latch` and its runtimes (decided 12-20). **Play natively** and kiosk mode
  hand the flow to it, with its window, GPU, ONNX, FFmpeg and Bluetooth.
- **Export standalone** writes the flow beside a copy of `latch` per OS.
- A signed app with the camera, microphone and location strings; permanent homes for the
  MediaPipe, FFmpeg and emulator builds before the CI artifacts expire (2027-03-21).

### Alongside: not blocked by the phases

- **Docs site** at latch.design/docs:
  - VitePress, built into the Netlify deploy;
  - *Using LATCH* and *Building on LATCH*;
  - the node reference generated, with "runs in Rust" badges from `browser-types.json`;
  - `npm run docs:shots` for screenshots.

  The first pages are getting started, the editor and the Control Panel.
- **Phone remote** on relay.clasp.to: a scoped token per session, the QR code on the Control
  Panel. CLASP 4.4/5.0 is in.
- **Repo diet:**
  - samples and opencv.js fetched on first use;
  - three-0.187.0 fetched by hash;
  - `llms-full.txt` generated;
  - `docs/agents` archived older than a month.
- **Structure:**
  - inject the stores into the engine, and move `NodeDefinition` to `engine/types.ts`;
  - split the big Vue files;
  - delete the Control Panel's dead group code;
  - `knip` for the rest.
- **Remaining native work:**
  - the Agent node;
  - Windows/Linux location and camera;
  - FFmpeg for Intel Macs;
  - the hardware checks.

## 5. Parity through the transition

- **Now:** TypeScript records, Rust replays (unchanged).
- **During phase 1:** each group's browser host is checked by replaying through the fakes, the
  same recordings from the other side. The hybrid flow test fails on a missing recording or a
  core that gave up (since today), and `browser-types.json` shows every move.
- **After the flip, per category:** the golden files are the spec. A change that moves them is a
  diff someone reads; the fakes keep checking the browser host and the native hosts are checked
  as now (the media nodes by hand against Chrome).

## 6. Decisions

Taken today: Mocari stays; the phone remote on relay.clasp.to; docs at latch.design/docs.

Needed from him:

1. **The cutover.** The core lives on `rust-rework`, which never merges to main, and main is what
   ships. "The core everywhere" means `rust-rework` becomes what ships at some point.

   Recommended: after phase 0 and steps 1a–1d, with the gallery checked in Chrome, merge PR #33
   at his word, make it main, and stop the double fixes.
2. **The TypeScript engine as a fallback** if wasm can't load. Every browser LATCH supports runs
   wasm, and keeping the fallback means keeping every TypeScript executor. Recommended: keep it
   until the flip, then drop it per category with the executors.
3. **Deleting the TypeScript executors at the flip.** That makes Rust the one behaviour and the
   golden files the spec. Recommended: yes.
