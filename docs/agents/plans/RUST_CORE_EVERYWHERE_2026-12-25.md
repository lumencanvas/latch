# The Rust core everywhere: the plan (2026-12-25)

The goal: every LATCH flow runs on the Rust core, in the browser, the desktop app and headless,
while a node written in TypeScript still works anywhere, beside Rust ones. Today the browser
runs all 408 types in Rust (`native/browser-types.json`), as `latch run` does natively. When this was
written it was 140, and neither the web deploy nor the desktop app shipped the core.

**His answers (evening), which revise the first draft:**
- Everything stays on `rust-rework` until it is all done; merging is considered then, not before. (Merged into `main`
  2026-12-28, #33.)
- **The TypeScript version of everything is kept**, packaged as an engine that can be dropped in.
  Nothing is deleted at a flip.
- Rust with hosts runs everything by default, Rust and TypeScript nodes still mix, and node UI
  stays Vue.

**Progress (2026-12-26):** phases 0, 1 and 2 are built: all 408 types run on the core in the browser,
and the TypeScript executors are a package fetched only when something runs one. Phase 3, the desktop
app, is next.

His decisions earlier today: **keep Mocari** (native Live2D stays on the vendored copy); **the phone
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

These are the numbers before phase 0; the ones after it are in §4.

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
- **Engines are kits.** `engine/engines.ts` holds them: Rust (default) and TypeScript today,
  chosen with `?engine=`. The TypeScript kit is the whole TypeScript implementation, in a package
  of its own (phase 2), and another engine registers the same way.
- **Two implementations, one behaviour.** The recordings say what a node does; both the Rust and
  the TypeScript have to match them. See §5.

## 4. Phases

Sizes are relative: S is a session, M a few, L a week or more of sessions.

### Phase 0: ship it and stop wasting the frame — built 2026-12-25

1. **The editor reads outputs instead of being sent them** (`stores/nodeMetrics.ts`). An engine's
   write is a field set; a component wakes only for the field it reads; a core node's outputs stay
   in the core until something shows them, then are read once a frame. Badges cross in one call.
2. **A page node that answers at once isn't awaited** on the core.
3. **`npm run bench`** (`tests/bench/frame.test.ts`). This MacBook, Node 22, median of 7 runs:

   | Flow | TypeScript | Rust core |
   |---|---|---|
   | 21 nodes | 0.14 ms | 0.02 ms |
   | 201 nodes | 1.28 ms | 0.11 ms |
   | 201 nodes, 20 of them shown | 1.22 ms | 0.14 ms |
   | 201 nodes, 1 in 4 run by the page | 1.30 ms | 0.60 ms |
   | 2,001 nodes | 12.7 ms | 1.03 ms |
   | 2,001 nodes, 1 in 4 run by the page | 13.0 ms | 5.4 ms |

   Vue's own drawing of the cards isn't in these.
4. **The builds carry the core.** Netlify builds it (`scripts/ensure-core.sh`); CI and `release.yml`
   build it once and every web and desktop build takes that file. 2.2 MB, 766 KB compressed.
   The Netlify and release paths are proven only once they have run.
5. **Engine kits and mix and match.** `engine/engines.ts`; and the Properties panel's *Runs in*
   switches a type that has both between Rust and TypeScript, from the next Play.

### Phase 1: the browser host, group by group (L overall)

`latch-wasm` gets `PageHost`, implementing `Net`, `Gfx` and the service hosts by calling one JS
object the HybridEngine passes in. That object calls the app's services.

For each group:
- add its types to `Core.types()`, and `browser-types.json` moves in review;
- replay its node vectors and the flow recordings through the browser host against the test
  fakes; they must match exactly;
- check the gallery flows that use it in Chrome.

**The host is split by domain.** Each has a Rust module in `native/crates/latch-wasm/src/page_net/`
and a TypeScript class in `src/renderer/engine/hybrid/host/` with the same file name. `mod.rs` holds
the one `impl Net`, a line a call. To add a domain:

1. `host/<name>.ts`: a class that calls the service the TypeScript node calls. A promise becomes a
   ticket (`host/tickets.ts`), its answer an object (`{ failed }` for an error).
2. A field in `host/index.ts`.
3. `page_net/<name>.rs`: the `extern "C"` type and the conversions.
4. In `mod.rs`: the getter, the field, and `Net`'s methods passed on.

**What crosses.** Plain data is copied; a page object (a texture, a `<video>`, pixels) crosses as a
handle, `handle:<kind>#<n>`, and is held while the engine or a host uses it. A page node's `<canvas>`
output is given to Rust nodes as a texture and back to page nodes as the canvas
(`host/canvases.ts`): the 3D scene has a WebGL context of its own.

**Checking a newly ported type** (every ported type runs on the browser's core: `latch-wasm/src/nodes.rs`):

1. Its stories and grid on the core, compared with the TypeScript recordings:
   `LATCH_ENGINE=core LATCH_CORE_NODES=<types> LATCH_VECTORS_NODES=<types> LATCH_VECTORS_LIKE=$PWD/native/vectors LATCH_VECTORS=<out> npx vitest run tests/unit/vectors/net.test.ts tests/unit/vectors/grid.test.ts`,
   then `node scripts/compare-vectors.mjs <out>`.
2. That every host call its Rust makes is answered. A story can match only because a missing host
   answers as the fake does by default (XR Input's), or because the Rust never asks: LLM → JSON started
   WebGPU on the stand-in a native host has, so in a page it always said there was none. `WebLlm`'s calls
   take the host now. What a native host hasn't (WebGPU in a page) no recording can
   show: `tests/unit/engine/hybrid-chat.test.ts` does, on the real engine.
3. The recorded flows (`LATCH_ENGINE=hybrid`, `flows.test.ts`). **This one is needed**: the stories
   run a node alone, so they can't see two nodes sharing state (the avatar's drivers broke with the
   Avatar still on the page) or what a page node hands a Rust one (Render 3D's canvas).
4. `LATCH_WRITE_BROWSER_TYPES=1 cargo test -p latch-wasm` rewrites `browser-types.json`.

**A camera's prompt or a model's load** is awaited by a TypeScript node inside its frame, which holds
up the whole flow. A Rust node looks again in the next frame and the flow runs on. The recordings
have the first, so the replay asks for it (`Engine::wait_for_answers`).

**A rule found on the way: a node whose Rust carries its own copy of something the browser has
stays on the page, or asks the page for it.** HTML Select brought an HTML parser: 0.7 MB on a
2.2 MB core, to do what `DOMParser` does. The same goes for Format Number and Array Sort (ICU, where
the page has `Intl`), and Schedule, XML and YAML (QuickJS): give each a host call instead.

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

**Every node type runs on the core** (2026-12-26: 408 of 408).

**Agent's run is the page's** (`services/agent/agentRun.ts`, which the TypeScript node uses too): the
question to the person, the model, and the tools that change the flow. The Rust node keeps the rules
about when a run may start: off when it came from a file, a goal from a wire is asked about first, 10 s
between wired runs. A native `latch` has no editor and nobody to ask, so its Agent says so and runs
nothing.

**Where the core's recordings differ from the TypeScript nodes', and why it's the harness:**

| Node | Differences | Cause |
|---|---|---|
| Audio to MIDI, Video Player, Texture to Data | 8, 9, 1 | An answer lands a frame apart: a Rust node asks and looks again, a TypeScript one is awaited |
| MIDI File Recorder, DMX Out | 6, 9 | Extra readings of the clock; one port's close and the listing in the other order |
| BLE Characteristic | 1 | A value read in the frame of a write shows that frame, not the next |
| Gaussian Splat | 10 | New splats land a frame later, in the description taken between frames |
| Character Chat | flow only | A card from the asset library lands two frames after it's asked for, not one: its address, then its bytes |
| Avatar | 1 | The first case only: the avatar library was still loading when it was recorded |
| CLASP Video Send | 1 | The page remembers whether the browser encodes a format and doesn't ask twice |
| Emulator | 2 | At Stop the game is torn down before its sound is let go of; the app's own lifecycle does the first |

**Mixing engines, the limits.** Bellows types share one transport and CONDUYT types one board, and
each engine keeps its own: set all of a kind to one engine together. FFmpeg types on both engines
load FFmpeg twice.

**Size of the core** as groups were linked (raw / brotli, budget 4 MB compressed): the pure nodes
5.9 / 1.6 MB, with latch-net 10.0 / 2.7, with latch-gfx 11.0 / 3.0, with physics 13.0 / 3.6.
Physics is Rapier, which lets the app's JavaScript copy go when 3D moves. With every
ported type moved: 10.8 / 3.0 MB. The page reads models, splats, avatars and motion files itself, so
those readers are left out of the wasm.

**3D and avatars in a page.** The core keeps the scene as data; `host/three` shows it as real three.js
objects, and gives the core the page's own under numbers of their own. three-vrm runs every avatar,
whichever language loaded it: the core says what its nodes asked (expressions, hidden parts, the time)
and takes back what moved. So a TypeScript node can move an avatar that Rust loaded, and the other way
round (`tests/unit/engine/hybrid-three.test.ts`).

### Phase 2: the TypeScript engine as a package (built 2026-12-26)

`packages/engine-ts` has every built-in's TypeScript executor and what only they used, by the same
`<category>/<id>` paths. Its README says what goes where.

- **Stayed in the app:** each node's `node.ts` (definition, buttons, migration), its Vue UI, the
  services both engines reach, and `ExecutionEngine` itself. The first draft moved its run loop too;
  it stays because the hybrid engine extends it and custom TypeScript nodes run through it.
- **How it loads:** one chunk, imported the first time a graph needs one of its nodes
  (`engine/tsNodes.ts`): on the TypeScript engine, for a type set to run in TypeScript, or when the core
  can't load. The first download went from 2.46 to 2.22 MB gzipped.
- **What holds the line:** an ESLint rule (only `tsNodes.ts` and tests import it) and
  `engine-kit.test.ts` (each executor in one place).
- **A new or custom node** still has its executor in its `node.ts`.
- **What it turned up:** six nodes' buttons set the TypeScript executor's own state, so they did nothing
  on the core. A button only presses now, and the executor takes the press.

### Phase 3: desktop (M)

One thing carries it: a **show**, a folder with a flow and what it plays with (its settings,
connections, assets and custom nodes). The app writes one, `latch play` plays it, and the same folder
serves all three uses, so there is one format to keep and one way to test it.

| Slice | What | State |
|---|---|---|
| 1. The editor on the core | CI and releases put the wasm core in the desktop build | Done: checked in a packaged app |
| 2. `latch play <show>` | Windows, events on stdout, a clean stop | Built 2026-12-26 |
| 3. **Play natively** | The app writes a show into its own folder (the asset library and custom nodes by path, not copied), starts `latch`, shows its errors on the nodes, and stops it | Built 2026-12-26 (`src/main/player.ts`, the button beside Stop); it gets the serial interface, Stream Deck and Bluetooth device picked this session |
| 4. `latch` in the app | A build per OS in the app's Resources, with the runtimes it opens (ONNX Runtime, MediaPipe, FFmpeg, the emulator's cores) | Built for a Mac with Apple Silicon (207 MB) and checked in a packaged app; `player.yml` builds the others |
| 5. **Kiosk on `latch`** | The kiosk's own screen, exit chord and watchdog, over slice 2's beat | Built 2026-12-27: a setting, off by default; checked in a packaged app |
| 6. **Export standalone** | A copy of `latch` with the show beside it, per OS; only what the flow uses | Built 2026-12-27: `latch export`, and **Export App…** on a flow's tab for the system it runs on. Other systems from the app wait for releases that carry their players |
| 7. Release | Signing with the camera, microphone and location strings; permanent homes for the MediaPipe, FFmpeg and emulator builds | The strings are in. The page's own runtimes and models are in the app (`scripts/pinnedFiles.ts`). A release checks that the player's libraries are signed as ours and load (`latch check`). `player.yml` builds all four platforms since 2026-12-27. The builds are on public `runtimes-*` releases since 2026-12-27, which he approved (`native/publish-runtimes.sh`); `runtimes-2` is the one in use |

What the slices settle:

- **`latch` is a process, not a library in the app.** A flow that crashes a driver takes `latch` down and
  not the editor, a kiosk can restart it, and an exported show is the same program.
- **The app talks to it over its pipes** (events out, `stop` in): no port to open, and it ends when the app
  does.
- **Secrets:** a connection's key goes in `connections.json`, readable by the user alone, removed when the
  show ends. An exported show leaves keys out unless asked.

### Alongside: not blocked by the phases

- **Docs site** at latch.design/docs: built 2026-12-27 (VitePress over `docs/`, in `build:web`). It has no
  "runs in Rust" badges, since every node does. Its pictures are made by hand: `docs:shots` is worth having
  once the UI settles.
- **Phone remote** on relay.clasp.to: built 2026-12-27 (`services/remote/`, `remote/`, **Phone** on the
  panel's bar). Not with the relay's scoped tokens, as first planned: a public relay is one anyone can
  listen to, so each phone has its own encrypted channel and the relay knows nothing of the flow. It
  needs `/remote` on latch.design, so it reaches real phones once this branch ships there.
- **Repo diet:**
  - the samples (25 MB) and `opencv.js` (10 MB) stay in the repo: his decision, 2026-12-27;
  - three-0.187.0 (3.7 MB) stays too: `latch-three/build.rs` reads it, so `cargo build` works offline and with no
    npm. Fetching it would save little and add a way for a build to fail (2026-12-28);
  - `llms-full.txt` generated: done 2026-12-28 (`scripts/llmReference.ts` serves `docs/LLM_REFERENCE.md` itself);
  - audits older than a month are in `docs/agents/archive/` (2026-12-27).
  - the first download: Monaco, over 1 MB of it, loads when a code editor opens since #55, and three.js with the
    engine since 2026-12-28: 0.97 MB gzipped, from 1.19. `tests/unit/build/firstLoad.test.ts` keeps both out, and keeps
    the phone's page free of the engine. The most of what's left is the node definitions with their help text (336 KB),
    which the node list, the search and every saved flow need at the start. Behind it comes the core, the biggest
    download: 2.84 MB with brotli since 2026-12-28, from 3.59 (link-time optimisation, the dictionary out of it).
  - 55 MB of ONNX Runtime that nothing loaded is out of both builds, and the desktop page is minified.
    10 MB of Monaco's scripts are out too (2026-12-27).
- **Structure:**
  - done 2026-12-27: an engine is handed the app it runs in (`engine/app.ts`) and imports no store; what a
    node is, is in `engine/nodeDefinition.ts`; the page's one engine is in `services/engine.ts`. The Control
    Panel's dead group code is gone (#59);
  - split the big Vue files: Local AI Models, the Properties panel, `BaseNode`, `ControlPanelView`,
    `AppSidebar`, `EditorView`, the Bluetooth manager, the flow tabs, and the template, shader, function and
    connection editors are done (2026-12-27). Every dialog is on `DialogFrame` and every menu on `PopupMenu`.
    The header, the runtime status and the node explorer too, and `ControlRenderer` (2026-12-28: a widget a
    file, the number field's drag in `useScrub`), and `TrackListEditor`, `AgentAccessMenu`, `DebugPanel` and
    `NodeView`. What's over 500 lines still is one thing each. The asset library's samples are their own part;
  - unused files and exports: done 2026-12-27, and `unreached-files.test.ts` keeps the files so.
- **Custom nodes:** finished on the desktop and in the browser app 2026-12-27 (`docs/guide/custom-nodes.md`).
  In the browser, a person sees the code and what it uses before any of it runs. A linked folder in Chrome and
  Edge, read again on each save, since 2026-12-28 (`services/customNodes/linkedFolders.ts`).
- **Connection passwords:** encrypted on the desktop since 2026-12-27, with the system's key, request
  templates' included.
- **Remaining native work:**
  - a character's Remember: done 2026-12-27 (`latch-host-data`), with Store's values, which the player lost at Stop;
  - the Agent: decided 2026-12-27, it stays in the editor. It changes the flow and asks a person first, and
    a player has no editor, no one to ask and nowhere to keep the change. The node says so there;
  - every example that ships, run natively on 2026-12-27 (110, with a made-up camera): what failed is fixed (OpenCV
    had no host, skinned meshes cast no shadow, code couldn't call three's methods, a canvas as a scene's
    background, lights in an order three.c has no program for, `lighter` drawing the whole canvas each time);
  - avatars people make (VRM 1.0 and 0.x, with MToon, look-at, colliders, limits, constraints): done 2026-12-27, drawn
    as Chrome draws them (`latch-three/extensions/mtoon.mjs`, `gpu3d/mtoon.rs`; 0.x in `avatar/load/vrm0.rs`);
  - the picture stopping when a new kind of material first appears: done 2026-12-28. Its program is built and compiled on
    other threads and kept for the next run (`latch-three/src/programs.rs`), and the 3D holds its last whole picture;
  - glTF packed with meshopt: done 2026-12-27, in the app too, which had no decoder for it either;
  - glTF packed with Draco: done 2026-12-28, in the app too (`services/visual/draco.ts`, `latch-draco`);
  - glTF material extensions and lights: done 2026-12-27 (`model/gltf/physical.rs`, `lights.rs`), drawn as Chrome draws
    them (`finishes`, `glass`, `gltfLights` in `pixels3d.rs`), and WebP textures, and
    `EXT_mesh_gpu_instancing` since 2026-12-28 (`model/gltf/instances.rs`). Still refused whole: AVIF textures, which
    need an AV1 decoder (none of the crates here has one). Those extensions' own maps, dispersion and Phong's specular map
    are drawn since 2026-12-28 (`finishMaps`, `specularMap`; fields added to the three.c fork);
  - OBJ, FBX and USD models: done 2026-12-27, read by three's own loaders in QuickJS (`latch-code/src/model_files.rs`).
    Not carried over: `Object3D.pivot`, which USDLoader sets only for a prim that has a pivot but no
    `xformOpOrder` (exporters write the order). Comparing them with Chrome (`objModel`, `fbxModel`, `usdModel`,
    `twoSided`) also got bump maps drawn (`extensions/bump.mjs`), a mesh without normals shaded flat, and
    see-through double-sided materials lit on both sides, back faces first (three.c fork, `da928c7`);
  - characters that are GLB, glTF or FBX files, and VRMs with files beside them: done 2026-12-27 (`avatar/load/normalize.rs`,
    `to_vrm.rs`), with the bones, units, faces and materials the app gives them;
  - Motion's VMD, VRMA, FBX and glTF files, and an avatar's own clips: done 2026-12-27 (`avatar/motion_files/`),
    measured beside the frame since 2026-12-28, as any model's file is read and its pictures decoded (`Net::aside`,
    `latch-workers`), and a glTF built (`Three::adopt`). OBJ, FBX and USD files still place their parts on the frame;
  - Render 3D's ambient occlusion and depth: done 2026-12-28 (`ao3d.rs`, `gpu3d/passes.rs`), depth fixed in the app too;
  - still missing in the native 3D: a USD's rectangular lights, lines and points lit by a mesh's material, a material's own
    env map (only an FBX brings one) and gradient maps with smoothing (only a Function sets one). Light maps and stepped
    gradient maps are drawn since 2026-12-27;
  - Shader's own vertex code: done 2026-12-28 (`latch-gfx/src/glsl/vertex.rs`, `gpu/program.rs`);
  - splats' colours that change with the view (spherical harmonics), and blending as WebGL does: done 2026-12-28
    (`gpu3d/splats.rs`; the three.c fork's `t3_renderer_set_encoded_blending`);
  - cameras on Windows and Linux: done 2026-12-28 (`latch-host-media/src/camera/`, FFmpeg films). A real one hasn't been
    tried on either; the player's build tries Linux's with the kernel's test camera. A Raspberry Pi's own camera module
    isn't a plain V4L2 camera, and may need `libcamerify`;
  - picking a device: Audio Input's Source, Webcam's Device while another camera is on, letting go of one, and Audio Input's
    Beat, done 2026-12-28 in both engines (`latch-core/src/devices.rs`, `engine-ts/src/shared/devices.ts`);
  - location on Windows and Linux: done 2026-12-28 (`latch-net/src/live_geo/system/`). The player's build asks a stand-in
    for GeoClue, and a Windows runner's own; nobody has tried it on a desktop yet;
  - Text to Speech's system voice on Windows and Linux: done 2026-12-28 (`latch-net/src/live_speech/system/`: SAPI, and
    Speech Dispatcher over its socket). The player's build has a real Speech Dispatcher say a line, and tries a Windows
    runner's voice; nobody has heard either yet;
  - Text to Speech's Kokoro: done 2026-12-28 (`latch-host-voice`, `latch-net/src/live_voice.rs`), opt in;
  - a voice cloning node, and ZONOS3 Mini as a voice: done 2026-12-28 (`services/ai/zonos.ts`; `latch-host-voice`'s
    `zonos.rs`; `native/build-zonos.sh`). Its server is on `runtimes-2` for Apple Silicon and Linux;
    there's no native build of it for Windows or Intel Macs;
  - FFmpeg for Intel Macs: done 2026-12-28, on `runtimes-2`;
  - Syphon and Spout: done 2026-12-28 (`latch-host-share`, two nodes, `latch share` for the editor). Only LATCH has been
    at the other end so far. Pictures go through memory; handing the GPU's own textures over would be faster;
  - the hardware checks.

## 5. Parity through the transition

- **Now:** TypeScript records, Rust replays (unchanged).
- **During phase 1:** each group's browser host is checked by replaying through the fakes, the
  same recordings from the other side. The hybrid flow test fails on a missing recording or a
  core that gave up (since today), and `browser-types.json` shows every move.
- **For good, since both are kept:** a node's behaviour changes in both. TypeScript records, Rust
  replays, and CI fails until they agree, as now. This is the cost of keeping both: every
  behaviour change is made twice. A node may be Rust-only (or TypeScript-only) and say so in
  `browser-types.json`; then the kit without it reports the type as missing.

## 6. Decisions

All taken: Mocari stays; the phone remote on relay.clasp.to; docs at latch.design/docs; all work
on `rust-rework` until it is done; the TypeScript engine is kept, as a package.
