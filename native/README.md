# native/: LATCH's Rust core

The Rust rework (`docs/agents/plans/RUST_REWORK_PLAN_2026-12.md`): the parity harness (N0), the
graph core (subflows, overrides and scenes included) and a headless runner (N1), and all of the
app's node types (`ported.json`): the pure nodes (N2), the network, device and Bluetooth nodes
(N3), the visual nodes on a wgpu renderer and the 2D overlays (N4), 3D on three.c, the code nodes
in QuickJS, the LLM, OpenCV, MediaPipe, avatar and audio nodes. Most shipped flows run entirely
natively and match the browser over 600 frames. The counts aren't copied here (they drifted):
`LATCH_COVERAGE=1 npx vitest run tests/unit/vectors/coverage.test.ts --reporter verbose` prints how
many node types are native, which shipped flows are, and which port completes the most next.
What's left, and what each remaining flow waits on: `docs/agents/plans/RUST_REMAINING_2026-12-15.md`.
The browser app runs it too, compiled to WebAssembly (`npm run build:core`, `src/renderer/engine/hybrid/`):
every built-in runs in Rust there, custom nodes in TypeScript beside them; `?engine=ts` turns it off.
Every visitor downloads it, so that build optimises all the crates together (`crates/latch-wasm/release.toml`);
`npm run build:core:quick` skips that while you're working on it. What few flows use, and is big, the page fetches and
hands over when a node asks, as the singers' pronouncing dictionary (`latch-voice/src/cmudict.rs`).
The desktop app ships both: the core for its editor, and `latch` itself for
**Play natively** (`npm run build:player` stages it for a local package; releases build it on each platform).

A comment here that names `registry/<category>/<id>/node.ts` means that node. Its declaration is there;
the TypeScript executor a port follows is `packages/engine-ts/src/nodes/<category>/<id>.ts`.

## How the two sides stay one behaviour

1. **TypeScript records.** With `LATCH_VECTORS=<dir>`, every `runNode` / `runFrames` call in the
   unit tests records its inputs, controls, timing and outputs (`tests/helpers/vectorRecorder.ts`).
   `tests/unit/vectors/grid.test.ts` adds a generated grid per node: each input over awkward values
   (`'3abc'`, `' 4 '`, `NaN`, `-0`, `1e21`, `null`, arrays, objects), each control over its range
   and off-type values, and 12-frame sequences with uneven `deltaTime` and toggling triggers.
   What generated cases miss, a node keeps in `node.vectors.ts` beside its `node.ts` (control
   combinations, multi-frame stories; `tests/helpers/vectorScenarios.ts`). A frame that throws is
   recorded as its message, and the case goes on, as the engine runs the node again the next
   frame on whatever state the throw left.
   `tests/unit/vectors/semantics.test.ts` writes a table of JavaScript conversions (`Number(v)`,
   `parseFloat`, `String(v)`, `JSON.stringify`, `+`, `ctx.num/bool/str`) and of `Date`'s local
   time in 16 zones (and a Function node's dates in six); `services.test.ts` tables of the
   services nodes share (sunrise and sunset) and of Schedule's next time in eight zones;
   `motions.test.ts` what Motion makes of a file of every format, with the files.
   `tests/unit/vectors/flows.test.ts` runs whole flows (`native/flows/*.latch`, and any gallery
   snippet made only of ported nodes) through the real `ExecutionEngine` on a mocked clock (and a
   wall clock moving with it, from a few seconds before a new year in UTC, noted in the file with its
   zone) and
   records every node's outputs and error badge (the runtime store's `lastError`) each frame,
   the nodes subflows expand into included: 120 frames for `native/flows`, 600 for a gallery
   snippet (the N1 exit test).
2. **Rust replays.** `cargo test` runs every recorded frame through the native executor, and every
   recorded flow through `latch_core::engine::Engine` on the same clock readings. Numbers must
   match bit for bit, except where a node passes through `sin`, `pow` and the like: V8 isn't
   correctly rounded and changes between versions, so those nodes allow a few ulps (`Parity::Ulps`
   on the node's `NODES` entry), and a flow containing one compares within 1e-12, since a last-bit difference
   spreads downstream. Strings and structures must be equal.
3. **CI does both.** The Unit Tests job records, and the Native Replay job replays. Changing a
   ported node's TypeScript behaviour fails the replay until the Rust side matches.

A network node is recorded against a scripted network. Its `node.vectors.ts` tells stories
(`net`): each frame says what happened before it (a connection's state, messages arriving,
publishes settling, fetches answering or failing), and `tests/unit/vectors/net.test.ts` plays
them on a fake connections store and a fake `fetch` (`tests/helpers/fakeNet.ts`) that log what the
node did in return (dials, subscribes, listeners, publishes, fetches, requests through an HTTP
connection). Timers are fake too, moved to each frame's time, so a request's timeout fires on the
frame the story's clock says. The replay plays the same events into a recorded host (`latch-nodes`'
`tests/common/net.rs`) and checks the node made the same calls. Natively a node pulls from the
host at the start of its frame (`latch_core::net`); in the browser the adapter pushes as things
arrive, and the recording places each arrival before the frame that sees it.

A node that draws on a 2D canvas (Text Overlay, Tracking Overlay) is recorded as the calls it makes.
The recorders give happy-dom's canvases a context that logs every call and property set as made
(`tests/helpers/fakeCanvas.ts`), and each upload logs the canvas's calls since the last as one
`gfxCanvas` entry with the texture it became, named `<node>/canvas<n>`. `measureText` answers by a
formula (UTF-16 length × px × 0.6), so layout replays exactly; real text widths are the raster's
to match. A texture drawn in is logged as the texture (`drawImage(texture#cam, …)`), which is what
a native canvas draws. A drawn canvas read back (`getImageData`: the Thermal Printer's picture)
logs its calls since the last read as one `gfxCanvasRead` with the rectangle, or the message
Chrome refuses it with, and holds noise named by the read (`canvas#<n>`), which the replay host
makes alike, so what the node does with the pixels replays exactly. Natively a node draws on `latch_core::canvas::Canvas2d`, which hands its
calls to the host in order (`Gfx::canvas_*`); the replay host logs them the same way. The pixels
are a separate check (docs/agents/plans/CANVAS2D_2026-12-16.md).

A button on a node (EEG Classify's Train, Record and Clear) reaches its executor through
`takePress`, not a wire. The recorder writes the presses waiting for each frame (`presses`), and the
replay hands them to `EdgeState::press`, which `Ctx::trig` takes as `takePress` is taken.

A node whose library loads lazily (CSV, XML and YAML's, EEG Classify's wasm) arrives some frames
into a run in the app and is there from the first natively. Its `node.vectors.ts` has a `prepare`
that loads it, which the grid, the net stories and the flows recorder await before recording the
node, so no recording depends on when the library lands.

Only nodes listed in `ported.json` are recorded. A test asserts the list equals the Rust registry.
`browser-types.json` lists the ones the browser runs in Rust (the wasm build's `Core.types()`), and
a test in `latch-wasm` keeps it true: `LATCH_WRITE_BROWSER_TYPES=1 cargo test -p latch-wasm` rewrites it.
The record files' shapes are typed in `tests/helpers/vectorFormat.ts`.

Where the app leans on the browser itself and happy-dom isn't the browser, the truth is recorded in
Chrome, from cases kept in `tests/chrome/`: a script run in the app's console (on `npx vite --port
5311`) posts what Chrome returned to `tests/pixels/receiver.mjs`, which writes it into
`native/defs/`, committed, so CI checks the native side without Chrome.
`tests/unit/native/chromeTables.test.ts` fails while a table was recorded from other cases than
the ones in the file. HTML Select is the first: `native/defs/html-select.json`, 508 pages and
selectors through the app's `selectHtml` (`tests/chrome/htmlSelect.ts`), which
`crates/latch-html/tests/chrome.rs` checks one by one, the differences it allows listed there with
their reasons. Its unit test and stories are still recorded in happy-dom, on pages both read
alike, for the node's wiring.

The 2D canvas's colours are the second: `native/defs/canvas-colors.json`, 455 strings set as
`fillStyle` (`tests/chrome/canvasColors.ts`), whether Chrome takes each and the pixel it fills.
`crates/latch-canvas/tests/chrome.rs` checks them: exact where Chrome keeps the colour in 8 bits,
within 1 where it keeps a fraction (Chrome's GPU draws those through half floats).

The 2D canvas's pictures are the third: `native/defs/canvas-pixels/`, 71 cases of the calls nodes
make (rects, strokes, paths, arcs, shadows, `globalAlpha`, every compositing operator, images,
image smoothing as the Thermal Printer shrinks and grows its pictures, save, restore, resize and
text; `tests/chrome/canvasPixelCases.ts`), drawn in Chrome and kept as
PNGs with the source images they draw. `crates/latch-canvas/tests/pixels.rs` draws each from the same
calls and compares premultiplied pixels: within 2, but for edges. Chrome anti-aliases rects and
circles analytically and other paths with 4× MSAA, and other GPUs differ again, while a pixel
here is covered by its exact area, which both come to on average; the pictures with edges are
listed there with how far they may be out, so a picture that comes into line fails until it's
taken off. Text's glyph edges are bounded the same way (Chrome on macOS has Core Text draw
glyphs, a little fatter). `LATCH_CANVAS_DUMP=<dir>` writes each picture as drawn here, to look at
beside Chrome's.

The 2D canvas's text is the fourth: `native/defs/canvas-text.json`, 111 `font` strings (what
Chrome reads each as) and 275 `measureText` cases in the overlays' family lists, sizes and
weights, on strings with kerning, ligatures, fallback scripts, emoji and both directions
(`tests/chrome/canvasText.ts`). `crates/latch-canvas/tests/text.rs` checks every metric exactly,
the ink's box within 1/4096 px. The measures are in the fonts of the Mac they were taken on, so
the test skips elsewhere, saying so; so do the text pictures.

Code a node shares with something that isn't recorded can be checked on its own, from a table the
app writes with `toMatchFileSnapshot` (`tests/unit/docs/nativeDefs.test.ts`, which fails while one
is stale). The thermal printer's bytes are such a table: `native/defs/printer-jobs.json` holds
pictures dithered every way (some chosen because `Float32Array` rounding decides a dot), and each
printer's print and feed over the options' edges, with cat printers' pause notifications and the
names that give a protocol away. `latch_net::ble::printer` checks against all of it.

## Run it

```bash
LATCH_VECTORS=$PWD/native/vectors npm run test:unit        # or just the grid:
LATCH_VECTORS=$PWD/native/vectors npx vitest run tests/unit/vectors
cd native && cargo test -- --nocapture                     # prints the coverage table
```

The replay writes `vectors/coverage.json`: per node, the frames that were exact, within ulps, or
different, and the cases it skipped. A case is skipped when another node type used the same node id
first (`dirty`), or when a value can't be written as JSON (`opaque`). `LATCH_VECTORS_NODES=all` records every node, ported or not.

With no vectors the replay fails rather than pass on nothing; `LATCH_VECTORS_SKIP=1` lets it skip.

Mutation testing (does the replay notice a broken engine?), with `cargo install cargo-mutants`:

```bash
cd native && LATCH_VECTORS=$PWD/vectors cargo mutants --test-workspace=true --timeout 150 \
  -f crates/latch-core/src/engine.rs -o /tmp/mutants
```

Both settings matter: cargo-mutants builds a copy of the tree, which has no (gitignored) vectors,
and by default runs only the mutated crate's tests, while the replay lives in `latch-nodes`.

## Run a flow

```bash
cd native && cargo build --release
./target/release/latch check flows/oscillators.latch     # what runs, what's on a loop, what isn't ported
./target/release/latch run flows/oscillators.latch --frames 120 --fps 60 --only st,mr
```

`run` prints one JSON line per frame (`{"frame":1,"t":…,"outputs":{node:{port:value}}}`, plus
`errors` for nodes that threw). The clock is simulated and random nodes draw from a generator
seeded by `--seed` (0 by default), so runs are reproducible. A flow using a node that isn't ported
is refused unless `--allow-missing`, which runs it with those nodes silent.

### The libraries it loads

MediaPipe, ONNX Runtime, FFmpeg, the emulator's cores and ZONOS3 Mini's server are opened as they're needed, from `runtime/`
(git-ignored). `native/fetch-runtime.sh` fills it for this machine; without one, the nodes that use it say so.
The ones LATCH builds itself are on its [`runtimes-2` release](https://github.com/lumencanvas/latch/releases/tag/runtimes-2):

1. A change to a build's workflow or script runs it (or run it by hand from Actions), and leaves an artifact.
2. `native/publish-runtimes.sh runtimes-3 <out dir> <run id>...` packs the artifacts and prints their hashes.
   Give it a run for every library, not only the new one.
3. Look through the out dir, then run the same line with `PUBLISH=1`. That makes the release, and it's public.
4. Put the new tag and hashes in `fetch-runtime.sh`.

### On the real network

`--realtime` runs frames on the wall clock, on the real network: OSC dials its WebSocket bridge
(`ws://host:port`, binary OSC; `live_osc.rs` tests it against a bridge in the test process), HTTP
Request fetches its direct URLs (`http://`, `https://`), with the node's timeout, and reads the reply as the app does (JSON
when the content type says so, text otherwise; a status outside 2xx is an error).
`crates/latch-cli/tests/live_http.rs` runs the binary against a small server in the test process.
CLASP nodes speak the wire format of `@clasp-to/core` 4.3.2 (`latch_net::clasp::codec`, byte for
byte, replayed from `_adapters/clasp-codec.json`) through a port of its client
(`clasp::client`) on a socket the node owns; `live_clasp.rs` runs them against `clasp-router` in
the test process, from a CLASP Connection node and from a connection in the connections file.
Not ported: decoding the legacy MessagePack frames (no 4.x relay sends them), video send/receive
(N4).
Function and Expression run their code in QuickJS (`latch-code`), one runtime per node with a
64 MiB heap and a second of the processor per frame (`limit.rs`: waiting doesn't count, and what the
host spends drawing the code's canvases is allowed apart); the executor's body runs as the TypeScript has it, and only
the error output's wording (QuickJS's, not V8's) is compared loosely. The code's `Math.random`,
`Date.now`, `new Date()` and Date's local time are the frame's random source, clock and zone
(`clock.js`). The crate docs list what QuickJS lacks (`Intl`, locale-aware comparison and
formatting).
CSV, XML and YAML run the app's own `services/data/formats.ts` and the libraries it loads
(papaparse, fast-xml-parser, yaml) in one QuickJS runtime they share, so documents parse with the
same quirks and error messages as in the app. The bundle, `latch-code/src/formats.js`, is
generated with the libraries' licences at its top: after changing formats.ts or upgrading a
library, run `npm run native:bundles` and commit the result (the unit tests fail until then).
A three.js object on a wire is three's own class over the store (`three.js`, with the classes bundled
from three into `three_classes.js`, loaded at a runtime's first object): what a method changes is
written back to the store when the run ends. Not there: a geometry's attributes in place, a
ShaderMaterial's `uniforms`, layers and `copy`. Custom nodes' runtimes have the same objects and canvases.
An OBJ, FBX or USD model is read by three's own loaders (`latch-code/src/model_files.rs`), in a runtime made for
the file, on a thread of its own. `model_files.entry.js` says the scene they build as `threeDescribe.ts` would, and
the store takes that (`Three::load`). Their pictures are asked for as the page's `<img>`s are, so an FBX shows up
at once and its textures follow, and a USD waits for all of its own.
An Avatar's file is read the same way (`latch-net/src/avatar/files.rs`, through `model/files.rs`), then made a
character in `avatar/load/`: a VRM by what its file says, a GLB, glTF or FBX by its bones' names
(`hackbuild-rig`, as the app's `@hackbuild/avatar` does).
Motion's files are read in `avatar/motion_files/`: BVH and VMD by `hackbuild-retarget`; a VRMA, FBX or glTF through
`model/files.rs` too, its clips played on its own skeleton and measured on the humanoid.
Schedule's cron patterns go the same way: the app's `services/time/cron.ts` and croner, bundled
into `cron.js`, in a runtime every Schedule shares, on the frame's `Date`; its times and sun
events are Rust.
LLM and LLM → JSON run on an AI Endpoint connection (below); LLM → JSON's shape checks and its
loose reading of a reply are the app's own (`llm-json/shape.ts`, `@hackbuild/structured`), bundled
into `structured.js`. This GPU (WebLLM) and Chrome's built-in model answer as in a browser without
them (no WebGPU; no Prompt API). Not native: a picture sent to an endpoint (no JPEG encoder yet),
and Character Chat (its character runtime and assets).
MIDI In and MIDI Out use the system's MIDI (CoreMIDI, ALSA, WinMM) in a `--realtime` run,
choosing ports by the name saved in the node, as in the browser; on Linux the build needs
`libasound2-dev`. A Serial Port node opens the port given by `--serial <path | usb:vid:pid>` (in the app the
browser asks which), and DMX Out takes it as its interface at its first frame, as if Choose
interface… had been clicked: 8N2 at 250,000 baud, Open DMX's break by the port's break signal,
and Stop's blackout as the run ends.
A `latch` built with `--features hid` drives Stream Decks over USB (`hidapi`; on Linux the build
needs libudev). `--stream-deck <serial|model|any>` names the deck the app's chooser would be asked
for, and a Stream Deck node without a deck takes it at its first frame, as if Choose had been
clicked (and looks again every few seconds while none is plugged in). What a deck is sent is
@elgato-stream-deck/core ported (`latch_net::stream_deck`), replayed packet by packet against the
library for every model (`_adapters/stream-deck.json`). Key images are JPEG made by
`jpeg-encoder`, whose DCT comes from the Independent JPEG Group's code: a build with this feature
that is handed out must say in its notices that it "is based in part on the work of the
Independent JPEG Group".
A run that isn't `--realtime` stays offline, so it is the same every time.

### With real connections

A flow file doesn't carry its connections (the app keeps them in its connections panel), so give
them in a file: a JSON list of connection configs in the app's shape (`services/connections/types.ts`:
`MqttConnectionConfig`, `HttpConnectionConfig`, `WebSocketConnectionConfig`, `AiEndpointConfig`),
with the app's defaults for what's left out. The app's own export (`exportConnections()`) works as
it is; CLASP connections are kept too, and others are skipped with a warning.

```json
[
  { "id": "broker", "protocol": "mqtt", "transport": "ws", "host": "localhost", "port": 8083, "path": "/mqtt" },
  { "id": "api", "protocol": "http", "baseUrl": "https://api.example.com", "headers": { "Authorization": "Bearer …" },
    "templates": [{ "id": "getUser", "method": "GET", "path": "/users/{{id}}" }] },
  { "id": "feed", "protocol": "websocket", "url": "ws://localhost:8080" },
  { "id": "ai", "protocol": "ai-endpoint", "api": "openai", "baseUrl": "http://localhost:11434/v1", "model": "gemma4:e4b" }
]
```

```bash
./target/release/latch run my-flow.latch --connections connections.json --frames 0 --only mqtt-in
```

`--connections` runs frames on the wall clock (`--realtime`; `--frames 0` runs until stopped).
MQTT works over all four of the app's transports, `mqtt` (TCP), `mqtts`, `ws` and `wss`. Payloads
are read and written as the app's adapter does (text, parsed as JSON when it is JSON; non-strings
sent as JSON). The test `crates/latch-cli/tests/live_mqtt.rs` runs the binary against a broker in
its own process (rumqttd) over all four.

TLS (`mqtts`, `wss`, `wss://` WebSocket connections, `https://` fetches) trusts the system's
certificates, as the browser does. For a broker or server with a private CA, point
`SSL_CERT_FILE` at its PEM (or `SSL_CERT_DIR` at a directory): those are trusted instead. The live
tests do just that with a CA made at test time (`tests/common/tls.rs`, a TLS proxy in front of the
plain servers). To try a flow against the app, `cargo run -p latch-cli --example
broker` serves MQTT on 1883 and MQTT over WebSocket on 8083 (the app's default MQTT connection).

An HTTP connection is `HttpAdapter` ported as functions (`latch-net/src/http_conn.rs`): the base
URL, the connection's headers (sent only to its own origin), templates with `{{placeholders}}`.
`tests/unit/vectors/adapters.test.ts` records the real adapter on a scripted `fetch` (cases in
`HttpAdapter.vectors.ts`, beside it) into `_adapters/http.json`, and `latch-nodes`'
`tests/adapters.rs` replays it. On a WebSocket connection (`ws://` or `wss://`) text messages are
read as the adapter reads them, and binary ones (a `Blob` in the browser) are skipped. The live
tests `live_http.rs` and `live_websocket.rs` run the binary against servers in the test process.

An AI Endpoint (an OpenAI-style chat server such as Ollama, llama.cpp's llama-server or LM Studio,
or Anthropic's Messages API) runs the app's own chat: `aiEndpointChat.ts` and `@hackbuild/chat`'s
remote engines, bundled into `latch-code/src/ai_endpoint.js` and run in QuickJS, one runtime on
its own thread per connection (a server that refused a JSON schema stays without one, as in the
app). The runtime asks the host for what a page gives it: `fetch`, each request sent with ureq
on a thread whose body is handed over as it arrives (`latch_net::live_chat`), a streaming
`TextDecoder`, and a URL's host. Replies stream into the nodes as in the browser, and the key never
shows in an error. `latch_net::chat::host` is the seam (latch-net can't depend on latch-code):
`latch-cli` gives the live host its chat with `LiveNet::with_chat`. The adapter's cases
(`AiEndpointAdapter.vectors.ts`: chunks split mid-line and mid-character, CRLF, comments, think
tags and reasoning, tool calls, errors, a refused schema, Anthropic's events) are recorded through
the real adapter into `_adapters/ai-endpoint.json` and replayed through the QuickJS chat;
`live_ai_endpoint.rs` runs LLM and LLM → JSON through the binary against a streaming server in
the test process. A connection broken mid-reply says "network error" (Chrome's wording for most
such breaks); an abort stops reading at the server's next bytes, then drops its connection.

### Pictures: PNGs and windows

Built with `--features gpu`, visual nodes draw on the GPU (Metal, Vulkan, GL or DX12) as the app's
shader renderer does; without it they draw nothing, as after a lost WebGL context. The overlays'
2D canvases (Text Overlay, Tracking Overlay) are drawn on the CPU by `latch-canvas` and uploaded,
their text in the system's fonts (looked for when text is first set, a few hundred milliseconds).

```bash
cargo build --release --features gpu
./target/release/latch run my-flow.latch --frames 60 --png out/        # out/<node>.<port>.png, last frame
cargo build --release --features window                                  # implies gpu
./target/release/latch run my-flow.latch --window                        # the first Main Output
./target/release/latch run my-flow.latch --window main,popup --fullscreen
```

`--window` shows outputs on the wall clock, each letterboxed over black as the app's output window
draws it: the nodes named (Main Output and Output Window ids), else the flow's first Main Output.
The first Main Output's window is the editor's page in its fullscreen view: its keys reach Key
Input, the page pointer is its, and Escape leaves fullscreen. An Output Window opens as its
controls say (another screen, fullscreen) and closing it closes only it (its `open` goes false).
Every window's mouse and fingers drive the one output pointer: Mouse & Touch, `iMouse`, and the
projection nodes' handles in edit mode. Several windows present without waiting on each other's
vsync. `crates/latch-cli/src/window.rs` lists what differs from the app (Keep Screen Awake isn't
held yet). The parts: `latch_core::input` is `pointer.ts` ported; `latch_core::window_host` is
what windows feed the flow; the renderer learns each window's state through a `WindowSlot`.

## Math

Node math comes from `latch_value::math` (the `libm` crate), never `f64::sin` and friends: those
call the platform's libm, so results would differ between macOS, Linux and Windows. `libm` gives
the same bits everywhere, and `clippy.toml` refuses the platform's. Against V8 it does better than the platform's libm almost everywhere:
- on macOS (Node 22) it beat Apple's libm in 21 of 22 functions, with `sqrt` tied;
- on Linux (Node 24, in CI) it beat glibc in 15, tied in 4, and trailed in 3: `tanh`, `log10` and
  `pow`, where glibc matches V8 on every input.

V8's own results also change between versions. So nodes that use these functions keep a small ulp
allowance. `tests/math_survey.rs` prints the counts from `_semantics/math.json`.

## Random numbers

A node's `Math.random()` is `ctx.random()`. When recording, each frame keeps the numbers its
executor drew (`random` in the vector file; for a flow, every node's in run order), and the replay
hands the native node the same ones, failing if it draws more or fewer. When running, the engine
draws from `latch_core::Rng` (xoshiro256**), seeded by `latch run --seed`.

Clock readings work the same way. `Date.now()` is `ctx.date_now()` and `performance.now()` is
`ctx.performance_now()`; each frame keeps what its executor read (`dateNow`, `perfNow`), and the
replay hands them back, failing if a node reads more or fewer. `new Date()` and `Date()` read
the clock without `Date.now()` in V8, so the recording has nothing for them: the replay gives
the frame's `Date.now()` reading and doesn't count it (`Clock::new_date`). When running, the engine's
`SystemClock` gives the wall clock for `Date.now()` and the frame's own reading for
`performance.now()`, so a simulated run (the CLI's) reads the time its frames carry. The zone
`Date`'s local time is in comes from the clock too (`ctx.time_zone()`): the system's when running,
the one a vector file was recorded in (its `timeZone`) when replaying.

`random`'s seeded Uniform hashes with `sin`, which magnifies `sin`'s last bit, so that node is
compared within a relative 1e-9 (`Parity::Relative`; its `NODES` entry explains the figure)
instead of in ulps.

## Error events

The engine reports every node's error after it runs, as `engine/errorEvents.ts` does: a throw
(its message), a soft error (a non-empty `error` output, else `_error`), or none. A node on a
wiring loop reports one when the engine is built. Only changes become events. They're kept under
the node's label: the layout's, else the definition's name. `Engine::error_events()` reads them,
and so does Catch Errors through `ctx.errors()`. A recorded frame keeps the browser's error state
whenever there is any, so Catch Errors' own tests replay too.

## Shared state

What nodes share, a module-level singleton in TypeScript (the message bus), is a
`latch_core::shared::Shared` value: one of each type per engine, made when a node first asks
(`ctx.shared::<T>()`). The engine calls its hooks where `ExecutionEngine` runs `defineLifecycle`'s:
- `on_start` on Play;
- `begin_frame` and `end_frame` around the nodes, before subflow instances fold;
- `gc` after an edit that removed an id;
- `dispose_all` on Stop.

A value made mid-run missed the hooks before it, so its `Default` must be what they would have
left. A grid case gets its own, with no frame hooks, as `resetNodeState()` and direct executor
calls give the TypeScript. `messaging/` (Send, Receive) is the first user.

## The store's flow, writes and scenes

The engine keeps the flow it runs as the editor's store holds it (`latch-core`'s `store`): the
running flow and its subflows as a load leaves them, with every write to node data in them by
`applyNodeData`'s rules (a write may disable code but not enable it, never changes a
node's type, and editing a code node's source clears its disabled flag). The graph is built from
it. A write comes from a node's special outputs, from a node asking (`ctx.write_data`: Scene
Morph's Recall A) or from a commit of overrides, and the running graph sees it as the browser's
does:
- a node of the flow at once (the browser runs the store's own node objects);
- a node inside a subflow, every copy of it, as the frame ends;
- a Subflow or Replicator node: the graph rebuilds as soon as the writing node returns, as the
  editor's watcher does mid-frame; the rest of the frame runs the nodes it started with, skipping
  removed copies, each copy and host keeping its frame-start data but reading through the new
  wires (a Replicator shrunk mid-frame lists its gone copies as `undefined` that frame).

A load migrates each node and puts subflows and the nodes that run them in step, as `App.vue`'s
watcher does (`subflow_sync`, the app's `syncSubflowPorts` and `syncSubflowInstances`): a
subflow's port records are rebuilt from its Subflow Input and Output nodes (records in a file
are never trusted), each Subflow and Replicator node takes its subflow's ports and parameters
(`_dynamicInputs`, `_dynamicOutputs`, `_dynamicControls`, which decide a Replicator's outputs and
what a scene may set), and a wire to a port its node lacks is removed, kept to come back with the
port. `native/defs/subflow-sync.json` holds what the app's load leaves of each flow in `flows/`,
checked against ours. A port id the app has to make (a port node with a taken id and no record)
is random there and made from the node's id here.

A host that edits the flow gets each write as a `DataUpdate` (`take_data_updates`) to keep, or
its next `update_graph` puts the old data back. `update_graph` replaces every flow, as a load
does (the sync runs); `update_flow` replaces the running flow alone, keeping the subflows as the
engine holds them, and syncs only when the edit changes what the sync reads (a node's choice of
subflow), as the watcher does. A removed node shows its last outputs until Stop
or Play, as `getNodeOutputs` does.

What a node asks of the engine besides its outputs is a `Request`, applied in order as it
returns: an override on any node (`setOverride`, `clearOverride`), a commit of its own, a data
write. A node whose dispose clears overrides it set hands them back from `release_overrides`,
which Stop and removal apply.

Scenes (`latch-core`'s `scenes`) are the flow's `scenes`, as a load keeps them
(`sanitizeScenes`). A node reads them through `ctx.scenes()`, a `SceneView` over the store's flow:
`findScene`, and the presets store's filters, which let through only controls a scene may set
(`trust`: no code, no internal key, no secret, no code node's source, no Subflow's `subflowId`;
`native/defs/scene-trust.json` holds the app's answers, checked against ours). Scene Morph's
TypeScript test fakes the store, so its cases can't replay alone (`Ported::by_flows`); the flow
recorder connects the presets store as `App.vue` does, and `scenes.latch` and
`scenes-subflows.latch` record it.

## JavaScript semantics

Nodes read raw values and lean on JavaScript's rules, so `latch-value` carries them, each checked
against tables recorded from V8 (`tests/unit/vectors/semantics.test.ts`, replayed by
`tests/semantics.rs`):

| Module | What |
|---|---|
| `number` | ToNumber, `parseFloat`, `parseInt` (V8's per-radix rounding), `Number#toString`, `toFixed`, `toExponential`, `Math.round`, ToInt32/ToUint32 |
| `lib` | `==` and `<` `<=` `>` `>=` over any values, truthiness, `typeof` |
| `json` | `JSON.stringify` (with `space`), and `JSON.parse` with -0, overflow to Infinity, V8's key order and V8's error messages |
| `object` | V8's key order (array-index keys first, ascending) and property reads on objects, arrays and strings |
| `jsstr` | String operations by UTF-16 code unit: `slice`, `split`, `indexOf`, `padStart`/`padEnd`, trims, case |
| `regexp` | `new RegExp`, `exec`, `replace` with `$` substitutions, `split`, on the `regress` crate |
| `date` | `Date`'s calendar arithmetic: local fields, `getTimezoneOffset`, `new Date(y, m, d, …)` and the local setters across DST gaps and overlaps, `toString`, in a zone from the system's IANA database (`latch_core::TimeZone`, on `jiff`). The code nodes' `Date` runs on it (`code-dates.json`: a Function node's code in six zones) |

`parseInt` in radixes other than 2, 4, 8, 10, 16 and 32 depends on the CPU above 2^53. V8 folds
digits in with `result * multiplier + part`, and its arm64 builds compile that to one fused
multiply-add while its x86-64 builds don't, so the native side does the same on each. A table
records the machine it was made on (`arch`) and the replay checks that machine's way, so both
ways are checked wherever the replay runs.

The dates table covers 16 zones picked to be awkward (negative DST in Dublin, half-hour DST on
Lord Howe, +5:45, Samoa's skipped day, DST at midnight, Troll's two-hour DST). V8 reads ICU's copy
of the tz database and the native side the system's, and the two can be different releases; a
zone whose offsets differ within the database's years is skipped and named rather than failed
(Morocco's, which changes in tzdata 2026f), and the check fails if UTC or more than a quarter of
the zones would be.

Known differences, all documented where they live:
- A lone surrogate (half of an emoji, from a slice) is U+FFFD natively. The recorder writes it the
  same way, as does every UTF-8 exit of a browser.
- Arrays and objects are shared (`Arc`), so passing one down a wire copies nothing and one shared
  value is `===` itself, as a JavaScript reference is; mutation copies on write
  (`Arc::make_mut`). A port must keep a reference wherever the browser does (a cached output, a
  list held until the next, an array passed on) and copy wherever it copies (`[...obj]`):
  Cue List's Go To and Changed compare with `!==`, so a copy each frame pins a playhead or fires
  every frame. `identity.latch` puts such nodes in front of Cue List.
- Inherited properties (`toString`, `constructor`) read as undefined, except in the nodes that
  look them up (a path walk, a template's `{{toString}}`), which use `object::inherited`.
- Arrays have no holes and no named properties. The recorder marks such arrays opaque rather than
  record what native arrays can't be.
- Duplicate named groups (`(?<n>a)|(?<n>b)`) construct natively, as in V8 12.5+ (Node 24, current
  Chrome), but not in Node 22.

## Port a node

1. Write `crates/latch-nodes-pure/src/<category>/<id_with_underscores>.rs` from the node's
   TypeScript executor, line for line. The rule is one Rust file per TypeScript source file: a node whose
   executor lives in a shared file (`packages/engine-ts/src/executors/input.ts`, `debug.ts`, `signal.ts`) joins
   that file's Rust counterpart (`inputs/mod.rs`, `debug/mod.rs`, `math/signal.rs`). Use `ctx.num/bool/str/trig` where the TypeScript does, and
   `ctx.control_or` / `latch_value` for raw `(ctx.controls.get(x) as number) ?? d` reads, so a
   string control takes part in JavaScript's `-` and `+` as it does in the browser.
2. End the file with its registration, as a `node.ts` ends in `defineNode`:
   `pub const NODES: &[Ported] = &[Ported::new::<T>("id")];`, with `.parity(..)` if it may differ
   in the last bits, `.bus(..)` if it is a message-bus end, `.no_outputs(why)` if its
   definition declares no outputs, and `.by_flows(why)` if it reads the flow it runs in (a
   recorded case can't replay it alone; a recorded flow must run it). Declare the file in its category's `mod.rs` (`pub mod`, and
   its `NODES` in the category's list); a test fails for an executor registered nowhere. Then run
   `LATCH_WRITE_PORTED=1 cargo test -p latch-nodes --test registry ported_json` to list it in
   `ported.json`.
3. If the generated grid can't reach a behaviour (options that only matter together, state over
   many frames), add `node.vectors.ts` beside its `node.ts`.
4. Record and replay. Fix differences on the Rust side; a difference that looks like a TypeScript
   bug gets fixed there first, with a test, and recorded again.

## Play a show

`latch play` plays a flow as a visitor sees it: its Main Output in a window, on the wall clock, until the
window closes. It takes a flow file, or a *show*: a folder with the flow and what it plays with.

```text
my-show/
  flow.latch
  show.json          { "fullscreen": true, "serial": "/dev/ttyUSB0" }    optional
  connections.json   the app's connections export                       optional
  assets/  nodes/    its asset library, its custom nodes                 optional
```

What outlives a run, Store's values and what characters remember, goes in the folder the show's `data`
names (`--data` on the command line), or in one for the flow: `latch-shows/<flow id>` under
`~/Library/Application Support`, `%APPDATA%` or `~/.local/share`. `LATCH_DATA` moves all of those. `latch run`
keeps nothing without `--data`.

```bash
./target/release/latch play my-show            # built with --features window,audio,…
./target/release/latch play my-show --fps 30   # run's options, over the show's own
```

A copy of `latch` with a `show/` folder beside it plays that when it's opened. `crates/latch-cli/src/show.rs`
lists the settings; `events.rs` what it says on stdout (playing, each node's errors, a beat a second), which
is what a program that starts it reads. `stop` on its stdin, Ctrl-C or a service manager's stop end it as
the Stop button does.

### Export it

```bash
./target/release/latch export my-show --to ~/Desktop --name "Lobby Wall"
./target/release/latch export my-show --to dist --player player-linux   # that system's latch and runtime/
```

makes a copy of `latch` with the show beside it: an app on a Mac, a folder on Windows and Linux. The `latch` in
a signed player's app (`native/player/LATCH Player.app`) copies that app instead and puts the show in its
`Contents/PkgInfo`, which a signature leaves out (`crates/latch-cli/src/packed.rs`), so what it makes is signed and
notarized as the player is. Of the
asset library, the custom nodes and `runtime/`, only what the flow uses goes along
(`crates/latch-cli/src/export.rs`, which names the nodes each library is for; a test finds one missing).
`--player` takes another system's player, as `stage-player.sh` lays one out. A Mac's from a bare `latch` can only be
made on a Mac, where it's signed. The app's **Export App…** runs this ([docs/EXPORT_APP.md](../docs/EXPORT_APP.md)).

## Layout

| Crate | Holds |
|---|---|
| `latch-value` | `Value` (undefined, null, bool, f64, string, array, ordered object), JavaScript's semantics (above), the vectors' tagged JSON |
| `latch-core` | The executor contract (`Ctx`, built from a runner's `Env`; the `Node` trait); `net` and `gfx`, what a node asks of its host (connections, devices, the renderer); `canvas`, a node's 2D canvas as the calls it makes; `trigger` (`isHigh`, rising edges); `shared` (state nodes share, with lifecycle hooks); `flow` reads a `.latch` v2 document, or a file of several (`exportedFlows`); `expand` (private) replaces Subflow and Replicator nodes with their subflows' nodes (`expandGraph.ts`); `graph` (private) is the flow as it runs: order, wires, instances, each node's carried state; `engine` runs it frame by frame as `ExecutionEngine` does and keeps engine-wide state through edits (`update_graph`); `store` (private) is the flow as the editor's store holds it, every write in it; `subflow_sync` (private) keeps subflows and the nodes that run them in step, as the editor does; `subflow_default`, a Subflow Input's Default as its port's type; `scenes` and `trust`, the flow's scenes and what a scene, preset or control write may set; `registry` maps node types to executors, which each node crate adds to (`latch_nodes_pure::register`); `three`, the three.js objects 3D nodes hand along (an arena of items as threeDescribe.ts describes them, three r187's math and colours, Pick's raycast, Environment's state, `animation` the AnimationMixer and its clips) |
| `latch-defs` | Every node's ports, controls and data version, from `defs/nodes.json` (written by `npm run docs:native`; a test fails while it's stale) |
| `latch-nodes-pure` | The pure nodes: math, logic, string, data, timing, inputs, subflows, the message bus; `outputs`, DMX Fixture and DMX Out (its interface through the host's Web Serial ports, `latch_core::net`); `sun`, sunrise and sunset (suncalc's, ported); `bellows`, the music theory and sequencing of bellowsjs 0.5.2 (MIT; TypeScript only, the C++ bellows being the DSP) that the theory timing nodes use, one file per source file, in JavaScript's numbers; EEG Classify, its classifier `hackbuild-biosignal`'s core (MIT, the Rust the app runs as wasm, pinned to the commit its npm 0.1.2 was built from), with `eeg`, the app's `services/eeg`: EEG blocks, the session, and the package's TypeScript around the core (`Float64Array.from`, the model import's 32-bit arithmetic); `audio/singer.rs`, bellows-voice's `Singer` and LATCH's singer manager on the shared kernel (Bellows Speak, Singer, Beatbox, Voice Keys, Mouth Voice), over `latch-voice`, with `audio/melody.rs`, the voice nodes' melodies, and `audio/mouth.rs`, a face's mouth read into vowels (Mouth Voice, Mouth Calibrate) |
| `latch-net` | The network and device nodes (MQTT, HTTP Request, WebSocket, OSC, CLASP, MIDI In/Out/Clock, Serial Port, LLM), on the host's connections, fetch and MIDI (`latch_core::net`); `http_conn`, the HTTP adapter; `chat`, the LLM node, its engines and reply runs, and `chat::host`, what a live host runs an AI Endpoint's chat with; `model`, 3D Model: three 0.187's GLTFLoader for glTF and GLB (`model/gltf/`), its files fetched through the host, and what comes of an OBJ, FBX or USD the host's `ModelReader` has read (`model/parsed.rs`); `data_url`, a `data:` URL's bytes; `ble`, Web Bluetooth's nodes (the generic ones, Neosensory Buzz, Muse, Thermal Printer), with `ble::printer` thermal printers' dithering and byte languages; `stream_deck`, what a Stream Deck is sent and what its keys report; `live`, the real network, MIDI (`midir`) and serial ports (`serialport`), with `live_chat` the HTTP an AI Endpoint's chat streams over, `live_hid` Stream Decks over USB, `live_camera` which camera a node means and what films it (AVFoundation on a Mac, else the host's `CameraHost`), `live_microphones` the same for microphones, `live_cv` the OpenCV nodes' worker (`cv` over `latch-cv`) and `throws` for what web-audio-api panics with where a browser throws |
| `latch-gfx` | The visual nodes, on the host's renderer (`latch_core::gfx`): the effect presets and effect-shader nodes, Shader, Main Output and the special outputs, Feedback and Frame Delay, the pixel readers, the projection warps, and the overlays drawn on a 2D canvas (`overlay` is `overlayCanvas.ts`); `gpu` (feature) is the wgpu renderer, which keeps the canvases (`latch_canvas::Canvases`), reads a texture they draw back and uploads them |
| `latch-cv` | The OpenCV nodes' image operations, ported from OpenCV 4.9.0's own source (Apache 2.0) as the app's opencv.js runs them: scalar paths only (that build has no SIMD), each float sum in OpenCV's order (wasm has no FMA), Emscripten's float functions from musl (`libm`). `worker` is `opencv.worker.ts` (its ops, each node's previous frame and MOG2). `_opencv/worker.json` and the float kernels' bitwise recordings (`opencv.test.ts`, the real opencv.js in-process) replay exactly in `tests/` |
| `latch-canvas` | The 2D canvas's pixels on the CPU, as Chrome draws them: `Surface` draws the ops a node makes (the drawing state and each setter's rules, paths, exact-area coverage, shadows, compositing, images) on a tiny-skia pixmap; `color`, a CSS colour as the canvas reads one (on `cssparser`'s tokenizer; not `calc()`, `color-mix()` or relative colours); `Canvases`, a host's canvases (chained ones drawn from each other); `font`, the `font` shorthand; `Fonts`, the system's faces (fontdb) as a family list and Core Text's fallback come to them; text set (harfrust, unicode-bidi), measured and outlined as Blink does. Colour emoji are measured, not drawn |
| `latch-host-data` | What a player keeps between runs, in a folder of JSON files written off the frame's thread: Store's values, and characters' memories, on the index `@hackbuild/memory` builds its wasm from. `_memory/sessions.json` (`characterMemory.vectors.ts`, conversations through the app's own memory) replays in its tests |
| `latch-html` | HTML Select: a page read as Chrome's `DOMParser` reads it (`html5ever`, scripting off, no parser form association), matched as its `querySelectorAll` matches (Servo's `selectors`, with Chrome's pseudo-classes and pseudo-elements; `state` is what each state pseudo-class matches in a parsed page). Not ported: constraint validation (`:valid`, `:invalid`, `:in-range`, `:out-of-range`), which fails with a message saying so |
| `latch-intl` | `Intl.NumberFormat` and `Intl.Collator` as Format Number and Array Sort use them, on ICU4X (its compiled CLDR; `icu_experimental` for percent and currency patterns and symbols). What V8 resolves a locale to comes from V8 (`native/defs/intl.json`: the languages its ICU has, the locales whose NaN or ∞ differ, written under the ICU it names). `_semantics/intl.json` (semantics.test.ts) is V8's answers over 77 tags × 3 styles × currencies × digits × 19 numbers, plus both collators over every pair of a 54-string corpus: every error, the collations and all but 13 locales match exactly; the 13 differ where the CLDR releases do (currency symbols, de-CH's group separator, Arabic digits' percent sign), counted against a budget (`intl_number_formats`). The default locale is the host's (`Clock::locale`: a recording's `locale`, or `LC_ALL`/`LC_MESSAGES`/`LANG` live) |
| `latch-code` | The nodes that run JavaScript in QuickJS (`rquickjs`): Function and Expression with memory and time limits; CSV, XML and YAML on the app's `formats.ts`; Schedule, its cron patterns on the app's `cron.ts`; LLM → JSON on the app's shape checks (`structured.js`). Every node's runtime reads the frame's clock, random source and time zone (`host.rs`, `clock.js`). `canvas` and `three` give code `OffscreenCanvas` and three.js's objects; `custom` runs custom nodes. `model_files`, not a node: OBJ, FBX and USD models through three.js's loaders. `ai_endpoint`, not a node: an AI Endpoint connection's chat for a live host. Not for wasm32 |
| `latch-audio` | bellows' kernel, natively: bellowsjs 1.0.0's C++ (`third_party/bellowsjs`), built as its WebAssembly module is (double, musl's libm through `include/math.h`), driven by the glue's messages ([`Kernel`]). Plugin engines are foreign channels as the glue makes them: bellows-voice's `vocal` is bellows' `VoicePool` (`src/vocal.rs`) over its C++ `VocalVoice` (`cpp/vocal.cpp`), on the module's callbacks. `_audio/*` (tests/unit/vectors/audioKernel.test.ts, the app's worklet script and the voice's plugin script run in-process) is replayed bit for bit, except the `vocal-*` scores: the app's voice computes on V8's `Math`, this one on musl's, so they are held to 1e-3 RMS and 1e-2 of the peak (`tests/kernel.rs` prints both) |
| `latch-voice` | bellows-voice 0.9.0's text layer (`third_party/bellows-voice`): text, lyrics and beat patterns to syllables in 31 accents (the English reader with CMUdict, IPA between slashes, numbers as words, allophones), sung and spoken timing, and the kernel events that sing a plan on the vocal engine. JavaScript's regular expressions through `regress`, NFC/NFD through ICU4X. `gen/data.mjs` writes `src/data.rs` (accents, voices, the engine's phonemes and params) from the package. `_voice/*.json` (tests/unit/vectors/voice.test.ts) is the package's own results over a corpus; `tests/vectors.rs` replays them |
| `latch-nodes` | Every native node, gathered for a host; its tests are the replay (nodes, flows, the semantics table, the math survey) and the registry checks |
| `latch-physics` | Physics World and Physics Body on Rapier, built as the app's rapier.js builds it, so the numbers match bit for bit |
| `latch-three` | three.c (three.js r187's API in C, from our fork, a submodule) on `latch-gfx`'s wgpu device, with LATCH's own shaders for it in `extensions/`; `programs` builds the shader programs three.c's tables lack on other threads (`latch-workers`) and keeps them between runs. `latch-gfx`'s `gpu3d` draws the store's 3D objects with it |
| `latch-host-ai` | The app's ONNX models on ONNX Runtime, a thread a model. A q8 model's convolutions along a line are done in floats, to the same answer (`quantised.rs`) |
| `latch-host-voice` | Voices made as samples, off the frame, a thread an engine. ZONOS3 Mini (`zonos.rs`) is Zyphra's own server, a program beside the player (`build-zonos.sh`) that answers only LATCH, and it also takes a voice from a recording. Kokoro 82M is opt in (`--allow-kokoro`). `reading.rs` runs the app's own cutting and phonemes in QuickJS, with eSpeak NG (GPL-3.0-or-later) fetched and checked, never included; `latch-net`'s `live_voice.rs` plays the samples through the audio graph and follows them by its clock |
| `latch-host-mediapipe` | MediaPipe's tasks through its C API (`tasks`), looking and loading on a thread of their own at the page's pace (`beside`), so a node is told what the last look saw and drawing never waits; the audio classifier on another (`audio`) |
| `latch-host-media` | FFmpeg's command line, for the FFmpeg nodes, recording and video files, and `camera`, the cameras of Linux (`v4l2`) and Windows (`dshow`) |
| `latch-host-share` | Pictures shared with other programs: Syphon (`syphon.rs`) on a Mac and Spout (`spout.rs`) on Windows, written from the two projects' sources (BSD: bangnoise and vade; Lynn Jarvis), so neither's library is needed. Each node's picture has a thread of its own (`shares.rs`). A Mac hands out what other programs announce on the main thread: a window's event loop hears it, and `pump` does without one. `cargo test -p latch-host-share` sends pictures between two processes |
| `latch-host-retro` | The Emulator: a libretro frontend, each game in a helper process |
| `latch-host-live2d` | Live2D's models on Mocari (`third_party/mocari`), an open runtime |
| `latch-draco` | glTF's meshes packed with Draco, by Google's decoder (the app's own `.wasm`, in an interpreter) |
| `latch-workers` | A few threads, one set a program, for what a frame shouldn't wait for: 3D programs, and the pictures and meshes of files being opened (`Net::aside`) |
| `latch-cache` | Where a fetched model is kept, and where the libraries above are found |
| `latch-custom` | Custom nodes from a folder, in JavaScript, TypeScript or WebAssembly |
| `latch-node-sdk` | What a custom node written in Rust is built on |
| `latch-wasm` | The core for the browser app; the page's half is `src/renderer/engine/hybrid/` |
| `latch-cli` | The `latch` binary: `check`, `run`, `play` and `export`, and `share`, which the desktop editor's Syphon / Spout nodes go through (`src/main/share.ts`) |

`flows/` holds hand-written flows that exercise the engine's rules (wire order, coercion, blank
controls, loops, a node that throws, a wire to a missing node) and subflow expansion:
`subflows.latch` (instances, Replicators with Copy Index and split lists, nesting, a subflow
that contains itself, missing ones), `subflow-ports.latch` (typed Defaults, an instance's own
values, repeated and malformed port records) and three budget flows, two of which put the
5,000-node expansion budget exactly on its boundary. `scenes.latch` and `scenes-subflows.latch`
morph and recall scenes (two morphs over each other's targets, Recall into a Subflow node's
parameter and a Replicator's count). `subflow-sync.latch` is a file out of step with its
subflows, put in step on load, then edited: a node switched to another subflow and back loses
and regains its wires (one whose single input was wired anew stays out, unless the new wire
was already there when it went), and an edit that changes no node's subflow leaves stale data as
it is.

A file's top-level `testScript` acts before given frames:
- sets and clears runtime overrides (`overrides.latch`);
- Stops and Plays (`restart`);
- edits the running graph (`graph`: new nodes and edges, as the editor's `updateGraph`;
  `live-edits.latch`, and the `edit-*.latch` flows: a type changed and changed back, an
  override set before its node exists, instances turning into nodes and back, a Replicator's
  count). As in the editor, a value an edit didn't change keeps its reference, and an edit
  settles (the subflow sync, the graph's watcher) before the next frame.

The recorder writes each frame's steps into the record (`script`, in the same shape, with an
edit's normalized document). The replay parses each strictly and applies it with `Engine::set_override`, `clear_override`,
`clear_all_overrides`, `stop`/`start` and `update_flow`.

The toolchain is pinned in `rust-toolchain.toml`.
