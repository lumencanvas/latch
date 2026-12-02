# A ChatGPT comparison of LATCH with Pd, Max, TouchDesigner and Node-RED: checked (2026-12-02)

The maintainer passed on a long ChatGPT assessment ("LATCH vs. Pure Data, Max/MSP, TouchDesigner and
Node-RED") to take with a grain of salt. This checks its claims about LATCH against the code (branch
`release-1.12`), checks the competitor claims that would change priorities against their own
documentation, and says what the plan takes from it. Its positioning ("an open-source visual
programming environment for connected creative systems"; breadth, not depth or raw performance)
matches `strategy/` already; the don't-overclaim list still applies.

## 1. Claims about LATCH, checked in the code

| Claim | Verdict |
|---|---|
| 376 nodes, 1.9.0, MIT | Stale but right for `main` (1.9.0); 389 on `release-1.12` |
| Frame-driven graph with a Dirty mode that skips unchanged stateless nodes; deferred async executors; ticking continues for hidden pages when outputs/recordings/schedules need it | **True** (`ExecutionEngine.ts`) |
| Audio Code runs user JS per 128-sample block in an AudioWorklet with state and 4 parameters | **True** |
| Arithmetic nodes run at control rate; below the audio nodes you write JavaScript | **True**: no visual audio-rate primitives (no `*~`, no gen~) |
| Triggers edge-detect, so bursts and repeated values can be lost | **True, and worse than stated**: MQTT, WebSocket and OSC inputs keep only `lastMessage`, with **no per-message pulse**; messages arriving within one frame collapse to the last, and two identical messages in a row are invisible |
| Weak at general GPU computation; no buffer/tensor type | **True**. A dormant, default-off WebGPU renderer seam and a TSL prototype exist (`services/visual/rendererBackend.ts`, `tslShader.ts`, blocked on the texture bridge): the natural route to compute |
| No profiling | **Half**: the engine measures every node's time per frame (`runtime.nodeMetrics[].executionTime`) but **nothing shows it**; the status bar shows only FPS |
| No standalone/headless runtime | **True** for headless. The standalone player (1.10) plays a flow without the editor; kiosk mode is decision 9 (open, the maintainer's) |
| Replicator expands subflows into up to 64 stateful copies | True (1.9.0) |
| "Persistent application state: basic" | Understated: `store` (persistent), presets and scenes, `scene-morph`, CLASP |
| "Error handling" | Understated: `catch-errors` exists |

## 2. Claims about the others, checked where they matter

- **TouchDesigner POPs**: real and official since the 2025 release: GPU compute-shader operators for
  geometry, particles, point clouds, DMX and general data ([2025 Official Update](https://derivative.ca/community-post/2025-official-update/73153),
  [Learning About POPs](https://docs.derivative.ca/Learning_About_POPs)). This is the gap that matters
  most against TD.
- **RNBO** exports VST3/AU, C++, Web (WebAssembly) and Raspberry Pi ([export targets](https://rnbo.cycling74.com/learn/export-targets-overview),
  [Raspberry Pi target](https://rnbo.cycling74.com/learn/raspberry-pi-target-overview)). LATCH has no
  equivalent and shouldn't chase one (a plug-in/DSP-product market isn't its audience).
- **Pure Data in the browser**: the assessment's "no browser execution" overstates it: WebPd compiles
  a patch to JavaScript/AssemblyScript and pd4web compiles vanilla patches to the web
  ([WebPd](https://github.com/sebpiq/WebPd), [pd4web](https://pypi.org/project/pd4web/1.2.3)). The
  editor isn't in the browser; LATCH's lead is the whole editor + runtime in a tab, not "Pd can't".
- Not checked and not repeated: its prices and its 1–5 ratings (opinion, not measurement).

## 3. What the plan takes, and what it doesn't

The useful core of the assessment: LATCH's next leverage is in a few primitives, not more effect
nodes. Weighed for LATCH's audience (artists, VJs, installation makers, hardware hackers):

| Recommendation | Decision | Plan item |
|---|---|---|
| Event semantics: queues, nothing lost in bursts | **Adopt, high.** It's a correctness gap for the IoT/installation persona, and small | **E1** |
| CPU/GPU profiling | **Adopt** (the data exists) | **P1** |
| Typed numerical buffers + GPU operators | **Adopt as a spike**, through the existing WebGPU/TSL seam | **G1** (3D track) |
| Headless/standalone deployment | **Partly**: the player exists; kiosk is decision 9 (the maintainer's). A Node.js runtime is a different product (most nodes need a browser); deferred. A long-run soak test is cheap and worth having | **K1** (with kiosk) |
| Visual DSP compiler (gen~-like) | **Defer**: Audio Code covers the code route; a visual compiler is XL and serves DSP research more than this audience | recorded |
| First-class multi-rate execution domains | **Not as a rewrite**: audio already runs in its own domain (Tone, worklets), inference is async; E1 gives event-rate semantics where it matters | recorded |
| Packages, versioned abstractions | Already planned (authoring-DX drop-in categories; the custom-node compiler is unwired) | existing |
| Public benchmark suite | **Not public performance races** (strategy: don't compete on performance). An internal frame-time regression bench and "how many nodes to build X" case studies are fine, later | recorded |

**E1, Every message counts.** MQTT, WebSocket, OSC, Serial (lines) and CLASP Subscribe gain a
**Received** pulse per message and a **Deliver** choice: *Latest* (today's behaviour, the default) or
*Every message* (an in-order queue, one message per frame, bounded, with a **Dropped** count), so a
burst of 100 messages between two frames arrives as 100 messages. Additive; tests drive bursts.

**P1, Performance view.** The per-node time the engine already measures, shown: a sortable list
(ms per frame, share of the frame budget) in the Debug panel, and a heat badge on slow nodes.

**G1, Buffers and GPU compute (spike).** A `buffer` port type (typed arrays with a shape) and a
Compute node (TSL/WGSL kernel over buffers) feeding instanced points and particles, through the
dormant WebGPU renderer seam; the spike decides whether the texture-bridge blocker can be crossed.

**K1, Unattended runs.** With the kiosk decision: a soak harness (a flow for hours: memory, errors,
frame time) and a watchdog.
