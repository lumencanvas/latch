# How it runs

For anyone who wants to know what happens after Play, or is about to work on it.
[Architecture](../architecture/ARCHITECTURE.md) has the detail.

## A frame

A flow is a graph. LATCH sorts it so that each node comes after the ones that feed it, then runs every
node once, in that order, many times a second. A node gets its inputs and controls, and returns its
outputs. That's all it can see: it doesn't know about the canvas, the other nodes or the window.

What a node declares (its ports, controls, help text and buttons) is separate from what it does each
frame (its *executor*). The editor needs only the first.

## The Rust core

The built-in nodes' executors are written in Rust, and one core runs in three places:

| Where | How |
|---|---|
| The browser, and the desktop app's editor | compiled to WebAssembly |
| **Play natively**, kiosks and exported apps | `latch`, a program with no browser in it |
| A server, a Raspberry Pi, a test | `latch run`, with no window |

The core does the work of a node and asks for everything else: open this camera, draw this shader, send
this MIDI note. Whoever answers is a **host**. In the page, the host is the browser's own WebGL, Web Audio
and Bluetooth. In `latch`, it's the system's. The node is the same code either way.

A frame of a 201-node flow takes about 0.13 ms this way, and about 1.4 ms on the TypeScript nodes: ten
times less (`npm run bench`, on one MacBook, with nodes that only compute). A small flow spends most of its
time in graphics and sound instead, so it won't look faster. A big one will.

## TypeScript nodes

They run beside the Rust ones, in one flow, wired to each other. That's how
[a node you write](custom-nodes.md) works, and you don't need to know any Rust for it.

Every built-in has its TypeScript executor too, in a
[package of its own](../../packages/engine-ts/README.md) that LATCH downloads only when something needs
it: if the core can't load, or if you choose TypeScript under **Runs in** in the Properties panel. Add
`?engine=ts` to the address to run everything that way. LATCH remembers it; `?engine=rust` goes back. The bar
along the bottom says which one is running.

## How the two stay the same

The tests record what each TypeScript node does: every input, every output, every call it makes to a
device or the renderer. The Rust one then has to give the same answers from the same recording, frame by
frame, before a change goes in. The [native README](../../native/README.md) explains how.

## What it downloads

Some nodes need a large runtime: ONNX Runtime and MediaPipe for AI, FFmpeg for video files, EmulatorJS
for games. The desktop app comes with them, and with MediaPipe's models, so those nodes work with no
network. In a browser each one is fetched the first time a node needs it, then kept. Either way LATCH
checks it against a known hash before running it.

Other models (Hugging Face's, for instance) are larger and yours to choose, so both download those when
you load them, and keep them. Text to Speech's Kokoro voice asks first, since part of it is GPL code:
**Allow Kokoro…** on the node covers the browser, flows you play natively and apps you export. From the
command line, `--allow-kokoro` agrees to it.

## Without a window

```bash
latch check show.latch                 # what's in it, and whether it can all run
latch run show.latch --frames 120      # run it, one line of JSON a frame
latch play show.latch                  # its Main Output in a window
latch export show.latch --to ~/Desktop # make it an app
```

`latch` is built from [`native/`](../../native/README.md).
