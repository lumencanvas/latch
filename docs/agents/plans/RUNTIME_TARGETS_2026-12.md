# Runtime targets: running flows outside the editor (design, 2026-12-08)

The maintainer's ask (2026-12-08): flows that run without the editor, the way Node-RED runs as a
background service. A **runtime target** says where a flow runs: a headless service, a
single-file binary, serverless, desktop, a Raspberry Pi, or a hosted platform. Anyone can define
one, and a platform that embeds LATCH can define its own. The parts of a flow that need a
browser or a person (a webcam, the Control Panel, a canvas you look at) are either served by the
host through adapters (the host's USB camera, an offscreen canvas streamed to a page) or split
into a generated front end. Flows that are pure server work (APIs, glue, devices) just run.

Sources:
- Codebase map (2026-12-08): the classifier is in the session scratchpad; the numbers below come
  from it.
- External research with URLs, summarised in §9.
- A native alternative track (three.c, native bellows, Rust core), researched the same day:
  `RUNTIME_NATIVE_RUST_2026-12.md`.

---

## 1. Where LATCH is today

- **The engine core is nearly portable.** `nodeState`, `expandGraph`, `graphIndex`, `inbox`,
  `trigger` and `overrides` need no DOM.
  - The blockers are few and named:
    - Pinia stores inside `ExecutionEngine.ts` (running state, metrics, definitions,
      `handleSpecialOutputs` writing to the flows store).
    - `requestAnimationFrame` in `frameDriver.ts`. Its `FrameHost` seam already exists, and XR and
      output windows already drive frames through it.
    - Vite-only `import.meta.glob` in the node registry.
    - Executor registration inside a Vue composable.
    - The engine takes Vue Flow nodes, not the file format's records.
- **The nodes are not portable.** Of 406 nodes, each counted under its most demanding need:

  | Needs | Nodes | Notes |
  |---|---|---|
  | Pure compute | 149 | math, data, logic, string, timing, subflows. These run anywhere once the engine does. |
  | Graphics (Three/WebGL/canvas) | 91 | One shared renderer, textures tied to one of three WebGL contexts. |
  | Audio (Tone/Web Audio) | 52 | An audio wire is an audio-graph edge, not a value. |
  | AI/ML | 46 | Transformers.js, ONNX, MediaPipe, WebLLM, OpenCV, mostly in workers. |
  | Devices | 36 | BLE, MIDI, serial, CONDUYT, Stream Deck, webcam, DMX. |
  | Network | 14 | MQTT, OSC, WebSocket, HTTP, CLASP. |
  | Files/storage | 8 | FFmpeg (wasm), file open and save. |
  | UI only | 10 | slider, knob, XY pad, keyboard, pointer, step sequencer… |

- **Declarations are too thin to plan from.**
  - `platforms` is `web | electron` on almost every node.
  - `requires` is on 31 nodes, from a 14-id vocabulary with nothing for audio, graphics,
    network or storage.
  - `connections` is declared by no built-in node.
  - `flowTrust.ts` hardcodes what the declarations lack.
- **Pieces that already point the right way:**
  - The v2 file format is pure and separates logic from layout. It carries the Control Panel,
    scenes and bindings, so it is the deploy artifact.
  - The Control Panel's exposed controls already define a front end.
  - The player is an editor-less shell with a trust summary.
  - Kiosk mode has a watchdog.
  - The 42 WebMCP tools are a control-API vocabulary.
  - CLASP is a first-party wire with bridges to OSC, MIDI, Art-Net, MQTT and HTTP.
  - `defineProtocol` adapters are the place to swap browser transports for Node ones.

## 2. The design in one picture

```
            flow.latch (v2 doc + capability manifest)
                          │
                 ┌────────▼────────┐   target manifests (built-in, user, platform)
                 │     Planner     │◄──────────────────────────────────────────
                 └───┬────────┬────┘   "what can run where, what to adapt, what to cut"
          host part  │        │  client part (optional)
        ┌────────────▼──┐  ┌──▼──────────────────┐
        │ LATCH runtime │◄─►│ Generated front end │  wire: CLASP (or WebSocket)
        │ engine + host │   │ panel, displays,    │  control tree /latch/<flow>/...
        │ services      │   │ client devices      │
        └──────┬────────┘   └─────────────────────┘
               │ adapters
   camera(v4l2/ffmpeg) serial MIDI HID BLE GPU(headless Chrome / Dawn) HTTP server, cron, KV…
```

Five pieces:
1. **Capabilities.** Every node says what it needs.
2. **Runtime core.** The engine with a host interface instead of stores.
3. **Host services and adapters.** Nodes ask for "a camera" or "a GPU context", never call
   `getUserMedia`.
4. **Target manifests.** What a place provides, and how to package for it.
5. **Planner and generated front end.** Split, adapt or refuse; generate the page that holds the
   human parts.

## 3. Capabilities (the foundation; everything else reads them)

- **A vocabulary that replaces `platforms`, `requires`, `connections` and `models`.** It is
  hierarchical, so a target can offer a narrower form:
  - `compute`
  - `clock.frame`, `clock.event` (both described in §7)
  - `net.client.{http,ws,mqtt,osc,clasp}`, `net.server.{http,ws}`, `net.udp`
  - `storage.kv`, `storage.files`, `storage.blob`
  - `audio.realtime`, `audio.offline`, `audio.out`, `audio.in`
  - `gfx.2d`, `gfx.webgl2`, `gfx.webgpu`, `gfx.display` (someone looks at it)
  - `ml.onnx`, `ml.transformers`, `ml.mediapipe`, `ml.llm`
  - `device.{camera,mic,serial,midi,ble,hid,gamepad,dmx,screen,motion,geo,xr}`
  - `ui.panel`, `ui.pointer`, `ui.keyboard`
  - `code.js`, `code.glsl` (code nodes)
- **Declared per node in its `node.ts`,** a few words each. A test checks each node's
  declaration against its import graph (the classifier, made permanent), so declarations can't
  drift. The same declarations then feed the trust prompt and docs, and replace `flowTrust`'s
  hard-coded sets.
- **The flow file carries a computed manifest:** the union of its nodes' capabilities, plus
  the node packages and versions it needs. Node-RED added this to flow exports in 4.1; RNBO
  exports carry the same kind of thing.

## 4. The runtime core (`@latch/runtime`)

- **`EngineHost` interface** in place of the stores:
  - definitions lookup
  - a metrics and error sink
  - a clock (`FrameHost`, plus an event clock)
  - storage
  - a logger
  - a "flow changed" sink (for `handleSpecialOutputs`)
  - services (§5)

  The editor implements it with Pinia, as it works today. The runtime implements it with
  plain objects.
- **Input format:** the v2 document (`NodeRecord`s), converted once. The Vue Flow shape is no
  longer required.
- **Node loading by manifest:** a build step emits one module per node (definition plus
  executor), split from its view (the 27 `.vue` components and the declarative `ui`). The
  runtime loads only the nodes a flow uses. No Vite globs, and no Tone or three unless asked.
- **Several flows per process,** one engine each. This also settles the roadmap's "several flows
  playing at once" question.
- **Determinism hook:** a virtual `now` for tests, soak runs and offline renders. 45 nodes read
  `performance.now()` directly; they move to `ctx.now`.

## 5. Host services and adapters

Nodes stop touching browser APIs. They ask the context:

```ts
const cam = await ctx.services.camera.open({ deviceId, width, height })   // frames: VideoFrame | ImageBitmap | raw RGBA
const port = await ctx.services.serial.open(spec)
const gl = ctx.services.gpu.context('three')                              // shared renderer, as now
```

- **Each service has implementations;** a host installs the one it has:

  | Service | Browser (today) | Node/Bun host | Headless-Chrome host | Remote (from a client) |
  |---|---|---|---|---|
  | camera | getUserMedia | ffmpeg/V4L2, µStreamer | Chrome on the host's camera | a phone or laptop page sends WebRTC |
  | serial / HID / MIDI | Web Serial / WebHID / WebMIDI | `serialport`, `node-hid`, `@julusian/midi` | Chrome's, or the Node ones over IPC | the client's own, over the wire |
  | BLE | Web Bluetooth | `@stoprocent/noble` (no root) | Node's | the client's |
  | gpu | the page's WebGL | Dawn `webgpu` (unproven with three) | Chrome with GPU flags | — |
  | audio | Web Audio | `node-web-audio-api` (Rust) | Chrome's | — |
  | ml | workers, WebGPU | onnxruntime-node, Transformers.js v4 | Chrome's | — |
  | net.server | — | `http` / `ws` | Node beside Chrome | — |
  | storage | IndexedDB / OPFS | files, SQLite | Chrome's profile | — |

- **"Remote" is the key idea for your webcam example.** The host doesn't have the device; a
  client does. The planner gives the node a remote implementation, and the generated page asks
  for that device and streams it (WebRTC for media, CLASP for values). The same node definition
  runs everywhere; only the service implementation changes.
- **Adapters are packages** (`@latch/host-node-serial`, `@latch/host-v4l2`…), with their own
  declared capabilities, so a platform can ship its own: GPIO, a vendor camera, a fleet's
  message bus.

## 6. Target manifests (user- and platform-definable)

A target is a capability set plus a packaging recipe. That combines WIT worlds (a named set of
interfaces a component needs), RNBO's export targets, and Home Assistant's add-on
`config.yaml` (declarative device mappings with an options schema).

```yaml
id: pi-installation
name: Raspberry Pi (installation)
extends: node-service
provides:
  - compute
  - clock.frame: { maxFps: 60 }
  - net.client.*
  - net.server.http
  - storage.files
  - device.serial: { adapter: serialport }
  - device.camera: { adapter: v4l2, devices: ["/dev/video0"] }
  - gfx.webgl2: { adapter: headless-chrome, gpu: true }
  - audio.out: { adapter: alsa }
limits: { memoryMB: 2048, longRunning: true }
remote: [device.*, ui.*, gfx.display]   # may be served by a client page instead
package:
  kind: oci-image                      # or: bun-exe, deno-exe, node-dir, cf-worker, electron-kiosk, static-page
  base: ghcr.io/lumencanvas/latch-runtime:arm64
options:                               # asked at deploy time; null = required
  mqttUrl: null
deploy:
  mode: pull                           # the device agent pulls snapshots (FlowFuse); or push / ssh / platform API
  discovery: mdns                      # shows up in the editor's target list (RNBO's runner)
```

**Built-in targets, in build order:**

| Target | Runs | Package | Good for |
|---|---|---|---|
| `browser` | everything (today's editor and player) | the app | now |
| `desktop-kiosk` | everything plus native devices | Electron, kiosk | installations (exists) |
| `node-service` | compute, net, server, devices, storage | dir / OCI image / systemd unit | APIs, IoT glue, a Node-RED role |
| `node-exe` | as above | `bun build --compile` or `deno compile` (Node SEA is still experimental) | one file you copy to a box |
| `chrome-host` | everything, headless, with the GPU | OCI image: Node + Chrome + the player bundle | server-side visuals, ML, MediaPipe |
| `pi` | `node-service` + `chrome-host` + V4L2/ALSA/GPIO | arm64 image | installations without a desktop |
| `serverless-event` | `clock.event` only: compute, net.client, KV | CF Worker / Vercel / Netlify function | webhooks, API endpoints, glue |
| `static-page` | browser-only flows | one HTML file (the player) | sharing, embedding (exists, as the player) |

## 7. Clocks, and why serverless is a narrower target

- **Two clocks:**
  - `clock.frame`: today's per-frame loop. It needs a long-running host.
  - `clock.event`: the graph runs once per event (HTTP request, webhook, cron, MQTT message),
    then stops; state lives in KV between runs.
- **Planner check for `serverless-event`:** no frame-clocked node, no live handles, state only
  through KV. Workers have 128 MB, minutes of CPU and lose memory when they hibernate, so
  anything per-frame goes to a container target instead (Cloudflare Containers, GA April 2026,
  is the bridge).
- **New server nodes** (the Node-RED staples), declaring `net.server.*` or `clock.event`:
  - HTTP In, HTTP Response, Webhook
  - Cron/Schedule (on the server)
  - WebSocket Server
  - KV Get/Set
  - Queue

  A flow made of these, compiled for `serverless-event`, is a function endpoint. Its OpenAPI
  description is generated from the HTTP In nodes.

## 8. The planner and the generated front end

**The planner** (pure TypeScript, runs in the editor and the CLI):
1. **Check:** each node's capabilities against the target's `provides`, and its `remote` list.
2. **Place each node:**
   - `host`, where the target provides what the node needs;
   - `client`, where the need is in `remote` (UI, display, a client device);
   - `adapted`, through a host adapter;
   - **refused**, with the reason and the nearest target that would take it.
3. **Cut the wires between host and client.**
   - **Serialisable types** cross as CLASP params, events or streams: number, string,
     boolean, trigger, array, buffer, data.
   - **Live handles can't cross,** so the planner moves whole subgraphs to keep them on one side
     and encodes only where unavoidable: texture, video and audio go over WebRTC (werift) or
     MJPEG; 3D objects and Rapier worlds never cross.
4. **Report** before deploy, in the editor: a coloured overlay of host, client and refused nodes,
   like the trust summary. The person can pin a node to a side.

**The generated front end:**
- **Built from what the flow already declares:**
  - the Control Panel's exposed controls and layout;
  - every display output (Main Output, Texture Display, Output Window);
  - UI-only nodes (slider, XY pad, keyboard);
  - remote devices (camera, mic, motion, MIDI on the client).
- **The player shell, slimmed:** no editor and no node library, only the client-side nodes and a
  CLASP client.
- **Served by the runtime itself** (small `net.server.http`), or built as a static bundle for
  any host.
- **Server-rendered canvas** reaches the page as a WebRTC track, MJPEG or a JPEG snapshot
  endpoint. Snapshots work today through the `latch_capture_output` path.

**The control tree is the runtime's public surface,** RNBO's runner pattern on CLASP:
- **Addresses:** `/latch/<flow>/<node>/<control>`, typed, ranged and normalised, for exposed
  controls only.
- **Commands:** play, stop, load snapshot, scene recall, health.
- **APIs on top of it:**
  - the generated page and the editor's "connect to target" view;
  - OSC and MIDI through CLASP's bridges;
  - HTTP and JSON-RPC for platforms;
  - the WebMCP tools, so an agent can drive a deployed flow.

  This is roadmap item 8.5 "control from anywhere" in a more general form.

## 9. What others do (research, 2026; URLs in the session's research report)

- **Node-RED:** the editor can be turned off, but the split is partial (Express still loads).
  Nodes are npm packages; since 4.1 flows carry their module list. FlowFuse deploys snapshots
  to devices through an outbound agent.
- **n8n and Windmill:** a queue with workers; Windmill routes jobs to worker groups by tags,
  signed so a worker can't claim more.
- **RNBO** is the closest analogue. It has a fixed list of target kinds with typed options
  (plugins, C++, Web, Pi). Device targets are discovered (an mDNS + OSCQuery runner) and get a
  control tree generated from the patch, with JSON-RPC commands. It has no user-defined targets,
  and LATCH can go further there.
- **cables.gl:** exports a zip with only the ops used, or an executable.
- **TouchDesigner:** TouchEngine embeds `.tox` components, Windows and macOS only, with no
  official headless Linux.
- **vvvv:** exports .NET executables (Linux and Pi as console apps).
- **Server-side web APIs:**
  - headless-gl's WebGL2 is experimental, so three.js won't run on it reliably.
  - Dawn `webgpu` for Node exists but is unproven with three.
  - Headless Chrome with GPU flags is the faithful path.
  - `node-web-audio-api` (IRCAM, Rust) is active.
  - Transformers.js v4 (February 2026) runs WebGPU in Node, Bun and Deno.
  - MediaPipe has no Node server path (Python only).
  - Devices: serialport, node-hid, @julusian/midi and noble are all maintained.
  - WinterTC (ECMA-429, December 2025) is the shared server web API baseline.

## 10. Security (a server target changes the stakes)

- **Code nodes run on someone's machine,** not in a tab.
  - `code.js` needs a sandbox per target: a worker without fs or net, isolated-vm, or a Wasm
    QuickJS.
  - A target may refuse `code.js` altogether.
  - Deploying a flow with code is an explicit, reviewed step, like the trust prompt.
- **Secrets never travel in the flow** (they don't today). Targets supply them from their own
  store, through `options`.
- **Exposure:**
  - The control tree and the generated page are off unless the flow exposes them.
  - Auth is the target's (a token, CLASP identity), with nothing public by default.
- **Adapters get only the devices the target maps,** as Home Assistant's add-ons do.

## 11. What it would take (phases)

| Phase | What | Size | Gives |
|---|---|---|---|
| R0 | Capability vocabulary; annotate 406 nodes (classifier first, then hand-checked); the drift test; the flow manifest | M | the basis for everything, plus a better trust prompt |
| R1 | Extract the engine: `EngineHost`, no Pinia in `engine/`, registry by manifest, definition/view split, `ctx.now`, engine per flow | L | the editor unchanged, and the core runs in Node under tests (no happy-dom) |
| R2 | `latch run flow.latch`: a Node/Bun service for compute, timers and net clients (mqtt.js, osc UDP, ws, fetch, CLASP); HTTP In/Response, Webhook, Cron, KV nodes; serial/MIDI/HID adapters; the control tree; health; Docker and systemd | L | Node-RED's role; APIs; installations without a screen |
| R3 | `chrome-host`: the same CLI starts headless Chrome with the player bundle; frames out over MJPEG, WebRTC and snapshots; the host camera through Chrome | M | server-side visuals, ML and audio with no node rewrites |
| R4 | Host services: move device, camera, GPU and storage access behind `ctx.services` (the 36 device nodes first, then the GPU path) | L | native adapters, and the "remote device" path |
| R5 | Planner, generated front end, CLASP between the parts, the editor overlay | L | split deploy: server brain, phone or browser face |
| R6 | Target manifests and deploy: the schema, built-ins, user targets, options, pull agent, mDNS discovery, `latch deploy` | M–L | user- and platform-defined targets |
| R7 | Serverless-event target (static check, KV, OpenAPI) and single-file executables | M | function endpoints, one-file runtimes |
| R8 | Platform embedding: `@latch/editor` + `@latch/runtime` + `@latch/targets` as packages; host API (spawn per flow, quotas, logs, secrets); revisit the cut "embeddable editor" item on this footing | L | LATCH inside another product |

- **Order:** R0 → R1 → R2 gives the most for the least. R3 is the fastest route to server-side
  visuals, because it reuses everything. R4 and R5 are where the "it just works on any target"
  feel comes from.
- **Rough total:** R0–R3 about 6–8 weeks; all of it about 4–6 months for one person. That's an
  estimate from the sizes above, not a schedule.

## 12. Decisions for the maintainer

1. **Packaging and licence:** are the runtime packages open, the same as the app? Is a hosted
   platform a product?
2. **The wire between parts:** CLASP (first-party, with bridges and the relay) is the
   recommendation; WebSocket stays as a fallback.
3. **First non-browser target:** `node-service` (R2) or `chrome-host` (R3)? R2 is the
   recommendation; R3 right after.
4. **Code nodes on servers:** sandboxed by default, or refused unless the target opts in?
