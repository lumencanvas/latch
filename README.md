<p align="center">
  <img src="public/logo-dark.svg" alt="LATCH Logo" width="120" height="120">
</p>

<h1 align="center">LATCH</h1>

<p align="center">
  <strong>Live Art Tool for Creative Humans</strong>
</p>

<p align="center">
  LATCH is an open-source visual flow/node programming environment that combines the best of TouchDesigner, PureData, Max/MSP, and Node-RED. Build complex audio-visual pipelines, 3D scenes, IoT integrations, AI workflows, and interactive experiences through an intuitive node-based interface.
</p>

<p align="center">
  Flows run on a <strong>Rust core</strong>: as WebAssembly in the browser and the desktop app, and as a native player with no browser in it, for kiosks, exported apps and machines without a screen. The editor is Vue 3 and TypeScript, and your own nodes can be JavaScript, TypeScript or Rust.
</p>

<p align="center">
  <em>Status: Active development · 411 built-in nodes · Rust core · Web, desktop and native player</em>
</p>

<p align="center">
  <a href="https://latch.design"><strong>🌐 Try the Demo</strong></a>
</p>

---

## Screenshots

<p align="center">
  <img src="docs/images/editor.webp" alt="Flow Editor" width="800">
  <br>
  <em>Node-based flow editor with type-safe connections</em>
</p>

<p align="center">
  <img src="docs/images/control-panel.webp" alt="Control Panel" width="800">
  <br>
  <em>Live performance control panel with exposed parameters</em>
</p>

<p align="center">
  <img src="docs/images/ai-models.webp" alt="Local AI Models" width="800">
  <br>
  <em>Browser-based AI with local model management</em>
</p>

<p align="center">
  <img src="docs/images/connections.webp" alt="Connection Manager" width="800">
  <br>
  <em>External connectivity: MIDI, WebSocket, HTTP, OSC</em>
</p>

---

## Downloads

Download the latest desktop app for your platform:

| Platform | Download |
|----------|----------|
| **macOS** (Apple Silicon) | [LATCH-mac-arm64.zip](https://github.com/lumencanvas/latch/releases/latest/download/LATCH-mac-arm64.zip) |
| **macOS** (Intel) | [LATCH-mac-x64.zip](https://github.com/lumencanvas/latch/releases/latest/download/LATCH-mac-x64.zip) |
| **Windows** | [LATCH-win.zip](https://github.com/lumencanvas/latch/releases/latest/download/LATCH-win.zip) |
| **Linux** (zip) | [LATCH-linux.zip](https://github.com/lumencanvas/latch/releases/latest/download/LATCH-linux.zip) |
| **Linux** (deb) | [LATCH-linux.deb](https://github.com/lumencanvas/latch/releases/latest/download/LATCH-linux.deb) |

Or [browse all releases](https://github.com/lumencanvas/latch/releases).

### Opening it the first time

- **macOS**: the app is signed and notarized by Apple. Unzip it and move it to Applications.
- **Windows**: the app isn't signed yet, so SmartScreen may ask: **More info → Run anyway**.

---

## CLASP Integration

LATCH has first-class integration with [CLASP](https://clasp.to) (Creative Low-latency Application Streaming Protocol) - a real-time communication protocol designed for creative applications.

### What is CLASP?

CLASP is an open protocol for connecting creative tools, hardware, and software in real-time. Think of it as a universal language for live visuals, audio, lighting, and interactive installations. It provides:

- **Low-latency messaging** - Sub-millisecond parameter updates
- **Hierarchical addressing** - Organized parameter namespaces (e.g., `/scene/light/intensity`)
- **Pattern subscriptions** - Subscribe to wildcard patterns like `/audio/*`
- **Atomic bundles** - Group multiple updates for synchronized execution
- **Quality of Service** - Fire-and-forget, confirmed, or committed delivery

### CLASP Nodes in LATCH

| Node | Purpose |
|------|---------|
| **CLASP Connection** | Establish connection to a CLASP router |
| **CLASP Subscribe** | Listen to parameter changes by pattern |
| **CLASP Set** | Set a parameter value on the router |
| **CLASP Get** | Get current value of a parameter |
| **CLASP Emit** | Send an event/trigger |
| **CLASP Stream** | Stream high-frequency data (audio, video frames) |
| **CLASP Bundle** | Send multiple updates atomically |

### CLASP Bridge Desktop App

To connect LATCH to **OSC**, **MIDI**, **DMX**, **Art-Net**, **sACN** or **MQTT** gear, use [CLASP Bridge](https://github.com/lumencanvas/clasp/releases/latest), a patchbay for macOS, Windows and Linux. Plug in what sends and what receives, and draw cables between them. It runs a CLASP relay on your computer, which LATCH connects to.

<p align="center">
  <img src="docs/images/clasp-bridge.webp" alt="CLASP Bridge's patchbay: an iPad running TouchOSC and test signals on the left, cabled to Resolume, Art-Net stage lights and a dashboard on the right, with live values on every jack" width="800">
  <br>
  <em>What sends on the left, what receives on the right, and live values on every jack</em>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/images/clasp-bridge-cable.webp" alt="A cable selected in CLASP Bridge, with its range, response curve and smoothing"></td>
    <td width="50%"><img src="docs/images/clasp-bridge-monitor.webp" alt="CLASP Bridge's monitor, listing every message with its address and value"></td>
  </tr>
  <tr>
    <td><em>Click a cable to map its range, pick a curve, smooth it or flip it</em></td>
    <td><em>The monitor shows every message as it passes</em></td>
  </tr>
</table>

Download it from [CLASP's releases](https://github.com/lumencanvas/clasp/releases/latest), or from the Connection Manager inside LATCH.

---

## Features

### Visual Programming
- Intuitive node-based editor with Vue Flow
- Type-safe connections with color-coded data types
- Real-time value inspection and monitoring
- Animated connection lines showing data flow
- Multi-flow support with tabs (create, rename, duplicate, close)
- Mini-map with nodes colored by category
- Undo/redo with command pattern
- Copy/paste/duplicate nodes
- Category filter with color badges
- Fuzzy search for nodes

### Audio
- Audio input from microphone/devices
- Real-time audio analysis (levels, bass, mid, high frequencies)
- Full synthesizer capabilities (oscillators with multiple waveforms)
- Effects processing (gain, filter, delay with feedback)
- Generative music: metronome-clocked arpeggiator, chord, progression, melody-walk, and scale-quantize nodes
- Bellows instrument + polyphonic voice (synthesis powered by bellowsjs, routed through the master bus)
- Powered by Tone.js and bellowsjs

### Video & Shaders
- Webcam capture with device selection
- GLSL shader editor with Shadertoy compatibility
- Live shader preview with real-time compilation feedback
- Blend modes (normal, multiply, screen, overlay, add, darken, lighten)
- Color generator and texture display nodes
- Main output node with large preview canvas

### 3D (Three.js)
- Real-time 3D rendering with Three.js
- Primitives: Box, Sphere, Plane, Cylinder, Torus
- Materials with PBR properties (metalness, roughness)
- Lights: Ambient, Directional, Point, Spot
- Scene composition and camera control
- GLTF model loading
- Renders to texture for integration with 2D pipeline

### AI Integration
- Browser-based ML with Transformers.js
- AI Model Manager modal with progress tracking
- Pre-load models before using AI nodes
- Text generation (GPT-2)
- Image classification and object detection
- Sentiment analysis
- Image captioning
- Feature extraction/embeddings
- Models run locally - no server required
- **Agent** node: a small AI agent inside your flow that adds, wires and sets nodes toward a goal you write, asking before each change

### Connectivity
- **CLASP protocol** - Full integration with [clasp.to](https://clasp.to) for real-time creative networking
- HTTP/REST requests (GET/POST/PUT/DELETE/PATCH)
- WebSocket connections (connect, disconnect, send, receive)
- MIDI input/output (notes, velocity, CC messages)
- OSC support via CLASP Bridge
- JSON parse/stringify utilities

### Devices (Web Bluetooth)
- Pair physical devices from a node or the header's "Add Bluetooth Device" panel — gesture-free reconnect, no re-chooser
- **Muse 2 EEG** headband: raw channels, δ/θ/α/β/γ band powers, blink & jaw-clench, focus/calm, contact & battery, with a live head-map view
- **EEG Classify**: teach it two of your own brain states from a few labelled takes, then read which one you are in, live
- **Thermal printers**: cat printers, Phomemo, YHK, ORGBRO and ESC/POS over Bluetooth, with a ready-made photo booth
- **Thermal printer** (ESC/POS — Phomemo/Nordic-UART): print live textures or text with a real-time dithered preview
- **Neosensory Buzz** haptic wristband: drive the 4 motors live, plus battery, buttons, and an experimental LED
- Generic **BLE Characteristic** node: pick a service & characteristic from named dropdowns (no blind UUIDs), read/write/subscribe
- Chromium-only (Chrome/Edge or the desktop app); nodes report "unsupported" gracefully elsewhere

### Computer Vision (OpenCV)
- Grayscale, Canny edge detection, threshold, contours, corner detection, morphology — OpenCV.js in the app, and the same operations in Rust when a flow plays natively

### Code Nodes
- JavaScript function nodes (restricted, not a full sandbox: code in a flow someone sent you stays off until you trust it)
- Expression evaluator for inline math
- Template string node
- Counter, Toggle, Sample & Hold, Value Delay utilities

### Advanced Features
- **Subflows**: group nodes into one reusable node that runs like any other (Ctrl+G to create, Ctrl+E to edit, Ctrl+Shift+G to unpack); drop a Subflow node and pick one to reuse it, each copy with its own state
- **Control Panel**: a panel of your flow's exposed controls and monitors
- **Player**: share a flow as a link or a small HTML file that plays it without the editor (its output beside its Control Panel). Nothing runs until the viewer presses Start, code nodes stay off unless they choose to trust it, passwords and keys are left out (code travels as written), and the player keeps its storage apart from the viewer's own flows (trusted code isn't sandboxed)
- **Multi-flow Tabs**: Work with multiple flows simultaneously

### Platform Support
- **Web**: Runs in modern browsers (Chrome, Firefox, Safari, Edge)
- **Desktop**: Full-featured Electron app with native hardware access
- Smart platform detection - nodes adapt to available capabilities

---

## Getting Started

### Prerequisites
- Node.js 22+ (CI and Netlify use 24)
- For the Rust core: [Rust](https://rustup.rs) and [wasm-pack](https://github.com/wasm-bindgen/wasm-pack). Without it, LATCH runs on its TypeScript nodes.
- npm or yarn

### Installation

```bash
# Clone the repository
git clone --recurse-submodules https://github.com/lumencanvas/latch.git
cd latch

# Install dependencies
npm install

# Build the Rust core (once, and after pulling changes to native/)
npm run build:core

# Start development server (web)
npm run dev

# Start development server (Electron)
npm run dev:electron
```

### Building

```bash
# Build for web
npm run build:web

# Build Electron app for current platform
npm run package

# Create distributable installers
npm run make

# Run tests
npm run test

# Type check
npx vue-tsc --noEmit
```

---

## Documentation

- [latch.design/docs](https://latch.design/docs/): all of this as a site, with search
- **New to this?** [The tutorials](docs/tutorials/README.md) start from an empty canvas, with pictures
- [Getting started](docs/guide/getting-started.md), [the editor](docs/guide/editor.md), [the Control Panel](docs/guide/control-panel.md), [sharing and showing](docs/guide/sharing.md), [your own nodes](docs/guide/custom-nodes.md) and [how it runs](docs/guide/how-it-runs.md)
- [Node reference](docs/nodes/README.md): every built-in node, its ports, controls and tips (generated from the code)
- [Author a node](docs/nodes/contributing.md): the practical guide to writing your own
- [Architecture](docs/architecture/ARCHITECTURE.md) and [Node specification](docs/architecture/NODE_SPEC.md)
- [Driving LATCH from an AI agent (WebMCP)](docs/AGENT_ACCESS.md)
- [Reference for language models](docs/LLM_REFERENCE.md): the flow format and every node in one file, so an LLM can write flows; also served at [latch.design/llms.txt](https://latch.design/llms.txt) and [/llms-full.txt](https://latch.design/llms-full.txt)
- [Changelog](CHANGELOG.md)

Plans, audits and session notes for maintainers and coding agents are in [docs/agents/](docs/agents/README.md).

---

## Node Categories

411 built-in nodes in 22 categories: Debug, Inputs, Outputs, Timing, Math, Logic, Audio, Visual,
OpenCV, Data, AI (Local), Code, 3D, Characters, Connectivity, Devices, CLASP, CONDUYT, FFmpeg,
Subflows, String and Messaging.
Browse them all, with ports, controls and tips, in the [node reference](docs/nodes/README.md).

---

## Custom Nodes

LATCH takes nodes you write yourself, with no build step. The desktop app loads them from a folder, and
again each time you save. In the browser, drop the node's folder on **Custom nodes…** in the sidebar.

```
custom-nodes/
└── my-node/
    ├── definition.json    # Node definition: ports, controls, metadata
    └── executor.js        # What it does each frame (or executor.ts, or executor.wasm from Rust)
```

[Your own nodes](docs/guide/custom-nodes.md) has a first node to copy, and where it goes.

---

## Technology Stack

| Layer | Technology |
|-------|------------|
| Engine and nodes | Rust: WebAssembly in the app, native in the player ([native/](native/README.md)) |
| UI Framework | Vue 3 + TypeScript |
| Node Editor | Vue Flow |
| State | Pinia |
| Build | Vite |
| Desktop | Electron (electron-vite, Electron Forge) |
| Audio | Tone.js, bellowsjs, Web Audio API |
| Video | WebGL2, MediaStream |
| 3D | Three.js |
| AI | Transformers.js (ONNX Runtime), MediaPipe, `@hackbuild/models` |
| Storage | IndexedDB (Dexie.js) |

---

## Design System

LATCH follows a warm, craft-inspired design system:

- **Colors**: Warm cream background (#f5f2eb), charcoal text (#2a2a2a), amber accents (#f59e0b)
- **Typography**: JetBrains Mono (monospace), industrial aesthetic
- **Style**: Sharp corners, offset shadows, uppercase labels, bracket logo motif
- **Icons**: Lucide icon library

---

## Data Types

Connections are color-coded by data type:

| Type | Color | Description |
|------|-------|-------------|
| `trigger` | Orange | Event signals (one frame) |
| `number` | Teal | Numeric values |
| `string` | Purple | Text data |
| `boolean` | Red | True/false |
| `audio` | Green | Live audio |
| `video` | Blue | Video frames |
| `texture` | Pink | GPU images |
| `data` | Gray | JSON objects |
| `array` | Sky Blue | Lists |
| `any` | Light Gray | Accepts anything |
| `scene3d` | Sky Blue | Three.js scenes |
| `object3d` | Light Sky Blue | 3D objects/meshes |
| `geometry3d` | Pale Blue | 3D geometry |
| `material3d` | Pale Blue | 3D materials |
| `camera3d` | Deep Blue | 3D cameras |
| `light3d` | Amber | 3D lights |
| `transform3d` | Pale Cyan | Position, rotation, scale |

---

## Roadmap

Shipped so far is in the [Changelog](CHANGELOG.md). The order of work is in
[docs/agents/plans/ROADMAP_2026-12.md](docs/agents/plans/ROADMAP_2026-12.md); the node-by-node design,
matching TouchDesigner, Max, Pd and Node-RED, is [docs/agents/plans/NODE_PARITY_PLAN_2026-11.md](docs/agents/plans/NODE_PARITY_PLAN_2026-11.md).
Done: foundations; feedback, textures, inputs and control; recording, output windows and presets;
audio; data, files, FFmpeg and hardware (1.6.0); 3D effects, environment light and the CONDUYT
category (1.7.0); Schedule, MIDI devices and MIDI Clock, tabs in step and versioned node data
(1.8.0); MIDI learn and key mapping, MIDI files (1.8.1); subflows that run, the Replicator, 3D for
creative coders (camera modes, clips, formats, Text 3D, picking, particles) and projection mapping
(1.9.0); the Timeline, the standalone player, characters and avatars, AI voices and models, Segment
Everything and GPU Particles (1.10.0). Still to come: character chat, depth to 3D, Gaussian splats,
physics, WebXR, kiosk mode, and more platform work.

---

## Contributing

We welcome contributions! Please see our [Contributing Guide](CONTRIBUTING.md) for details.

### Development Setup

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/amazing-feature`
3. Make your changes
4. Run tests: `npm test`
5. Commit: `git commit -m 'Add amazing feature'`
6. Push: `git push origin feature/amazing-feature`
7. Open a Pull Request

---

## License

MIT License - see [LICENSE](LICENSE) for details.

---

## Acknowledgments

Inspired by:
- [TouchDesigner](https://derivative.ca/) - Real-time visual development
- [Node-RED](https://nodered.org/) - Flow-based IoT programming
- [Max/MSP](https://cycling74.com/) - Audio/visual patching
- [PureData](https://puredata.info/) - Open-source visual programming
- [nodes.io](https://nodes.io/) - Web-based creative coding

Built with:
- [Vue Flow](https://vueflow.dev/) - Vue 3 flowchart library
- [Tone.js](https://tonejs.github.io/) - Web Audio framework
- [Three.js](https://threejs.org/) - 3D graphics library
- [Transformers.js](https://huggingface.co/docs/transformers.js/) - Browser ML
- [bellowsjs](https://www.npmjs.com/package/bellowsjs) - Synthesis and voices
- [MediaPipe](https://ai.google.dev/edge/mediapipe) - Tracking

---

## Support

- [GitHub Issues](https://github.com/lumencanvas/latch/issues) - Bug reports and feature requests
- [Discussions](https://github.com/lumencanvas/latch/discussions) - Questions and community

---

*Created by [LumenCanvas](https://lumencanvas.com) - 2026*
