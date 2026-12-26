# The Rust core in the browser app (2026-12-24)

The maintainer asked for the Rust core to run in the browser app too, not only natively, with
TypeScript nodes still working beside it: built-in ones, custom ones, and a mixture.

## 1. What runs where

The browser app runs `latch-core`'s engine compiled to WebAssembly (`latch-wasm`). The engine
owns the frame: run order, subflow expansion, wires and coercion, controls and overrides,
triggers, error badges and events, special outputs, live edits. Each node runs on one side:

- **In Rust**: nodes whose Rust executor needs no host service. That's 140
  (`latch-wasm/src/nodes.rs`, `Core.types()`): math, logic, string, timing, messaging (Send and
  Receive together, the only users of the bus), subflows, code's counter, template, toggle and
  value delay, data but Store, and the input nodes that are only controls (Constant, Keyboard,
  Knob, Slider, Textbox, XY Pad, Trigger, Clock).
- **In TypeScript**: everything else, unchanged: WebGL and three.js, Tone.js and bellows,
  MediaPipe, Transformers.js, devices, the debug views, and every custom node. A browser has these
  services and the Rust build doesn't; its WebGL textures can't pass between renderers anyway
  (three WebGL contexts, see memory).

A node type is *foreign* to the engine when TypeScript runs it. The engine runs Rust nodes until
it reaches a foreign one, then hands that node's call out (its inputs, controls, overrides,
timing, wired outputs) and waits; the app runs its executor, awaiting it if it returns a promise
(the webcam and MediaPipe do, every frame), and gives the outputs back. So an async TypeScript node
holds the frame exactly as it does in `ExecutionEngine`.

## 2. The pieces

1. **`latch-core`: a resumable frame.** `frame(now)` becomes `begin_frame`, `resume` (runs native
   nodes; returns the next foreign node's `Call`, or none at the frame's end), `give` (that node's
   result) and `end_frame`. Native hosts never have a foreign node, so `frame` is the same code
   run straight through; every recorded vector and flow still checks it. Also: a deferred node's
   late result (`late`), and a journal of what Rust nodes did that the app must see (overrides set
   or cleared, errors thrown).
2. **`latch-wasm`** (wasm-bindgen): the engine with the browser's registry, a clock on `Date.now`
   and `performance.now` with the page's time zone and locale, `Math.random`, and the value bridge.
   Values cross as JavaScript has them. Plain data converts (arrays, plain objects, `Uint8Array`,
   `Float32Array`, `Blob`s made natively); anything else (a texture, an audio node, a class
   instance, a function) crosses as a handle, `Value::Opaque("handle:js#<n>")`, which is how
   native hosts already pass textures and videos, and comes back as the same object. An array or
   object a TypeScript node gives comes back to a TypeScript node as the same object (identity,
   `===`), and an unchanged Rust value as the same JavaScript object frame after frame, as a
   Constant's list stays `===` itself.

   What the bridge keeps for that is let go after 2 frames unused. Every node's outputs cross to
   the page each frame (the editor shows them), so nothing on a wire is unused that long. A handle
   is kept while any value the engine holds has it (`Engine::held_values`: outputs, overrides),
   then 2 frames more. The one case that loses: a page object made fresh each frame, held only in
   a Rust node's state for longer (a Value Delay of `ImageData`s) comes back undefined; the same
   object each frame (a texture, a canvas, an audio node) is held by its source's outputs.
3. **`HybridEngine`** (`src/renderer/engine/hybrid/`), a subclass of `ExecutionEngine`. It keeps
   the frame driver, the executor registry, deferred nodes, the node-state lifecycles and the
   subflow bookkeeping, and replaces the frame: the core drives it, calling back for each foreign
   node. After each crossing the core's data writes go to the flows store and the overrides
   module is kept in step both ways; after the frame each node's outputs and badge go to the
   runtime store, as `executeNode` puts them there. `getExecutionEngine()` makes one unless the
   TypeScript engine was chosen (`?engine=ts`, kept), and it runs the TypeScript engine itself
   while there is no core.
4. **Custom nodes** register as they do now (`registerExecutor`): their types are foreign. Their
   definitions go to the core too (`latch_defs::replace`), so it assembles their controls and
   coerces their inputs as `ExecutionEngine` does; an edited definition goes again and the next
   load builds from it. A built-in type keeps the core's own definition.
5. **Edits** reach the core as a document of the running flow and its subflows, without node
   positions (the core reads only labels from the layout here), and one equal to the last loaded
   isn't loaded: a drag or a selection, which the graph's deep watch reports on every pointer
   move, costs a serialisation, not a rebuild.
6. **Failure**: an error the core returns (a flow it can't load) or a trap (a panic, logged to the
   console with its message first) and the page runs on the TypeScript engine from that frame on,
   saying so. The Rust nodes' state starts fresh there. After a trap no new core is made from that
   module; after an error, the next edit while stopped tries again.

## 3. How it's checked

Status 2026-12-24: built, and every check below passes.

- `latch-nodes/tests/foreign.rs`: every native flow with math, logic and string made foreign and
  run by the test's host gives, frame for frame, what it gives run natively (20+ flows, 1000+
  foreign calls).
- The whole-flow recordings (`tests/unit/vectors/flows.test.ts`) run again with
  `LATCH_ENGINE=hybrid` (`npm run build:core` first, the recordings made by a run without it):
  every node's outputs and badge, every frame, equal the TypeScript engine's recording of the same
  flow, the recording's random draws handed out again. All 145 pass (the native flows and every
  ported gallery flow). Numbers may drift by 1e-12 (relative, with an absolute floor), as the
  native replay allows downstream of `libm`'s math: the core's `sin` is `libm`'s, not V8's.
- `tests/unit/engine/hybrid-engine.test.ts`: a page node between Rust ones, the same object back
  through Rust nodes, overrides both ways, a Rust node's button press, throws and soft errors, a
  deferred node's late result, a custom node's defaults and an edited definition, an edit loaded
  and a drag not, a fresh object every frame let go while one on a wire stays, a trap falling back
  to TypeScript, and no core (the TypeScript engine).
- The app in Chrome (Claude in Chrome), `?engine=rust`: Rule 110 Garden runs at 60 fps (its
  L-system, cellular rhythm and metronome in Rust, bellows and the spectrum in TypeScript); an
  octave edit mid-run reaches the sound (Monitor 293.66 → 587.33 Hz); Stop and Play again work.
- Again after the audit's fixes (2026-12-24, later): Rule 110 Garden at 59–61 fps through a drag
  and a BPM edit mid-run (the metronome's bars speed up to match); Frutiger Aero (shaders, blur,
  blend, 3D and text crossing the core as texture handles, subflows, bellows) at a 59 fps mean
  on both engines in the same view, the bridge steady at 65 kept values and 15 handles over 300
  frames; A Day Goes By at 60 fps, no badges, nothing in the console but Vue Flow's old
  `selectionKeyCode` prop warning (both engines). Merry Main Street waits on the camera on both
  engines (not granted in the check).
- The gallery pass (2026-12-24, later): every example that needs no AI model (96 of 107), on the
  core and on the TypeScript engine, in the Claude Chrome profile. The page's camera is a canvas
  stream and its mic an oscillator (`getUserMedia`, `enumerateDevices` and the permission query
  replaced in the page), so the camera and mic flows run without a prompt. Each: open as new,
  Play, 3.5 s, then 500 ms counted (frames, fps), each node's outputs and badge, the run's errors
  and the console. Both engines: the same outputs, badges, errors and console on all 96, at
  59–62 fps. The only badges are what has no device here (printer, Muse, MQTT, DMX, the CONDUYT
  board). What differed was sampling (an Interval's output is there only on its tick's frame),
  load (two fps gaps while a test run shared the Mac) and GitHub's raw host answering 503 for a
  minute (Live2D's sample model; again on the core, all three Live2D examples load).
- Two of the 11 model examples on the core: YOLO Object Detector (detections out at 60 fps) and
  Depth Mirror (Depth Anything v2 small, loaded through the app's prompt; depth maps out).
- The printer, with a fake cat printer in the page (its GATT service, characteristics and writes,
  put where pairing leaves a device): Snap and Print and the Thermal Photo Booth print the same
  16 KB on both engines, from the canvas button, a scripted press and the Control Panel tile.
- The engine stays awake through `keepAwake` in these runs: with the Claude window behind others
  Chrome stops the animation frames, which showed as examples running 0 frames.

What the gallery pass found, fixed (on main too, PRs #43–#45, as they're not the core's):

- Opening a big flow (Merry Main Street, 134 wires) while another played threw "Maximum
  recursive updates exceeded in component <App>": the watch handing edits to the engine was deep
  over the store's nodes and edges, which Vue Flow writes each wire's ends onto as it draws them.
  It watches what runs now (`whatRuns`); a drag doesn't reach the engine either.
- A tap on the Control Panel's Trigger tile (a trackpad's down and up a few ms apart) set the
  value on and off inside one frame, so the trigger never fired and Take a photo printed nothing.
  The tile holds a press on 100 ms, as the node's own button does.
- After a reload Chrome forgets the Bluetooth devices the page was given unless
  chrome://flags/#enable-web-bluetooth-new-permissions-backend is on (`getDevices()`); the nodes
  say so now. A GATT connect that never answers is given up after 20 s, so the node tries again,
  and Stop no longer warns "Invalid transition: disconnecting + RESET".

What the runs found, fixed:

- The core's own nodes released overrides (a Scene Morph deleted) that the page hadn't been told
  of when it pushed its overrides back: the journal is mirrored before every push, and a commit's
  clear is journaled too.
- The core re-ran the editor's subflow sync on every document it was given; the page's store
  runs it only when its ports change. The core takes the page's flows as given
  (`Engine::replace_graph`).

The audit after the first build found (fixed, each with a test above):

- Handles were kept 3600 frames by time alone, and Rust-made values 120: a TypeScript node making
  a fresh object every frame (Texture to Data's continuous `ImageData`, 8 MB a frame at 1080p)
  would have had the page hold a minute of them. Now by what the engine holds, then 2 frames.
- An edited custom node's definition was never sent again (`latch_defs::add` refuses an id it
  has), so new ports or defaults didn't reach the core until a reload of the page.
- Every pointer move of a drag during a run rebuilt the core's graph.
- A core error or panic would have stopped the run: the frame driver doesn't catch a rejected
  frame, so the animation loop ends there.

Speed (2026-12-24, the flows test's harness, its fakes included, timing only `executeFrame` and
`updateGraph`; this Mac under other sessions' load, so one flow's frame time moves ±30% between
runs):

- All 145 recorded flows: 672 s of frames on the TypeScript engine, 689 s on the hybrid (×1.03,
  within the noise). Flows that are mostly TypeScript nodes (WebGL, audio, MediaPipe) run the
  same: Frutiger Aero 61 → 43–44 ms a frame, Merry Main Street 72–105 → 73–103, Cookie Clash
  60–61 → 62–78.
- Flows the core runs itself are much faster: the subflow budget (about 5,000 expanded nodes a
  frame) 190 → 27 ms a frame, its edge and copies variants 49–56 → 22–25 ms.
- `updateGraph` with nothing changed (a drag): 0.2–0.9 ms for 30–85-node flows, as on the
  TypeScript engine (0.1–1.0), once each definition's JSON is kept (it was 1.7–3.6 ms
  serialising them all on every call); 36 ms for the subflow budget (43 on TypeScript).

CI (`browser-core` in ci.yml, from 2026-12-24): after the unit tests record the flows, the core is
built as `npm run build:core` builds it (wasm-pack 0.13.1, pinned, from its release), linted for
wasm32, and every recorded flow and the unit test run on it. lumencanvas/latch is public, so
standard runners cost no minutes.

## 4. Using it

`npm run build:core`, then open the app: on rust-rework it runs on the Rust core (the console says
`Running on the Rust core`, the status bar `Web · Rust core`). `?engine=ts` chooses the TypeScript
engine and `?engine=rust` the core; the choice is kept in `localStorage['latch.engine']`, so the
Control Panel's address (which has no query) and a reload keep it. Without the build, or if the
core fails to load, the app runs the TypeScript engine and the status bar says `TypeScript`. A run
started before the core loads stays on TypeScript until Stop.

The default flipped to the core on 2026-12-24 (later), after the gallery pass in §3 found nothing
different from the TypeScript engine. The deploys don't build the core (no wasm-pack on Netlify),
so they're the TypeScript engine either way, and main never had the core.

## 5. Not in this step

The GPU nodes in Rust in the browser (wgpu on WebGPU would be a fourth renderer; textures can't
pass), QuickJS nodes (the browser runs JavaScript itself), and the editor running without the
TypeScript engine at all.
