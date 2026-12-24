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
3. **`HybridEngine`** (`src/renderer/engine/hybrid/`), a subclass of `ExecutionEngine`. It keeps
   the frame driver, the executor registry, deferred nodes, the node-state lifecycles and the
   subflow bookkeeping, and replaces the frame: the core drives it, calling back for each foreign
   node. After each crossing the core's data writes go to the flows store and the overrides
   module is kept in step both ways; after the frame each node's outputs and badge go to the
   runtime store, as `executeNode` puts them there. `getExecutionEngine()` makes one when the core
   is chosen and loaded (`?engine=rust` or the setting), else the TypeScript engine as today.
4. **Custom nodes** register as they do now (`registerExecutor`): their types are foreign. Their
   definitions go to the core too (`latch_defs::add`), so it assembles their controls and coerces
   their inputs as `ExecutionEngine` does.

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
  deferred node's late result, a custom node's defaults, and no core (the TypeScript engine).
- The app in Chrome (Claude in Chrome), `?engine=rust`: Rule 110 Garden runs at 60 fps (its
  L-system, cellular rhythm and metronome in Rust, bellows and the spectrum in TypeScript); an
  octave edit mid-run reaches the sound (Monitor 293.66 → 587.33 Hz); Stop and Play again work.

What the runs found, fixed:

- The core's own nodes released overrides (a Scene Morph deleted) that the page hadn't been told
  of when it pushed its overrides back: the journal is mirrored before every push, and a commit's
  clear is journaled too.
- The core re-ran the editor's subflow sync on every document it was given; the page's store
  runs it only when its ports change. The core takes the page's flows as given
  (`Engine::replace_graph`).

Not in CI yet: building the core takes wasm-pack (about 2 minutes) and the comparison needs the
recordings, so it would add a job to every push (Actions minutes, his call).

## 4. Using it

`npm run build:core`, then open the app with `?engine=rust`, or set
`localStorage['latch.engine'] = 'rust'` (the console says `Running on the Rust core`). Without the
build, or if the core fails to load, the app runs the TypeScript engine. A run started before the
core loads stays on TypeScript until Stop.

## 5. Not in this step

The GPU nodes in Rust in the browser (wgpu on WebGPU would be a fourth renderer; textures can't
pass), QuickJS nodes (the browser runs JavaScript itself), and the editor running without the
TypeScript engine at all.
