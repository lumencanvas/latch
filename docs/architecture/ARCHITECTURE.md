# LATCH — Architecture Deep Dive

**Last updated**: 2026-12-28. The list of nodes is [Nodes](../nodes/README.md). The Rust core is described
in `native/README.md`.

> Naming note: the product is **LATCH** (Live Art Tool for Creative Humans). "CLASP" is only the
> first-party realtime-connectivity protocol (`@clasp-to/core`), one node category — not the app.

---

## Overview

LATCH is a node-based creative-coding environment — Vue 3 + TypeScript + Vite, packaged for web and
desktop (Electron Forge). This document describes the *current* module structure, the execution
model, and the extensibility architecture. The 411 built-in nodes, in 22 categories, are each declared in
one folder: `registry/<cat>/<id>/`.

Key libraries: Vue Flow (node editor), Pinia (state), Three.js (3D/shaders), Tone.js + Meyda
(audio), Transformers.js + ONNX Runtime + MediaPipe (in-browser ML), Dexie (IndexedDB, DB name
`latch`), `@clasp-to/core` (realtime connectivity).

---

## Layered structure & the acyclic rule

```
src/renderer/
├── registry/            # Node DECLARATIONS (ports/controls/metadata) + the auto-discovery glob
│   ├── <category>/<id>/node.ts   # defineNode({ definition, actions, migrate, … }); a new node's executor too
│   ├── <category>/<id>/XNode.vue  # optional bespoke SFC (component escape hatch)
│   ├── nodeRegistry.ts   # import.meta.glob('./**/node.ts', { eager, import:'default' }) → the registry
│   ├── allNodes.ts       # their definitions; tells the store of the drop-in categories
│   ├── components.ts      # derives Vue Flow nodeTypes + CUSTOM_NODE_TYPE_IDS from `component`
│   └── nodeTypeIds.ts     # leaf that breaks the flows→components→registry cycle (see below)
├── engine/              # What runs a flow
│   ├── ExecutionEngine.ts # the per-frame rAF graph executor (topo sort, coercion, lifecycle drain)
│   ├── app.ts             # what an engine is handed of the app around it
│   ├── nodeDefinition.ts  # what a node is: the definition's types
│   ├── hybrid/            # the same engine with the Rust core running the frame, and its hosts
│   ├── engines.ts         # the engines a page can choose from
│   ├── tsNodes.ts         # gives an engine the built-ins' TypeScript executors, fetched when needed
│   ├── defineNode.ts      # the NodeSpec contract + `models` derivation
│   ├── nodeState.ts       # defineNodeState / defineLifecycle (self-registering cleanup)
│   ├── nodePresses.ts     # a node's buttons, for whichever engine runs it
│   ├── trigger.ts         # canonical TRIGGER value + rising-edge helper
│   └── connection.ts
├── services/            # audio · visual · ai · connections · clasp · ble · emulation · messaging
│   │                      # security · input · assets · worker · database.ts · fileFormat.ts
├── stores/              # Pinia: flows · nodes · runtime · ui · history · connections · assets
├── components/          # Vue UI: nodes/BaseNode.vue, controls/NodeView.vue, editor, layout, panels
├── composables/         # useExecutionEngine (wires executors + lifecycles into the engine), …
├── views/  router/  assets/  utils/  data/

packages/engine-ts/      # The built-ins' executors in TypeScript: nodes/<category>/<id>.ts
native/                  # The Rust core, its nodes, and the desktop player's hosts
```

**The acyclic rule (the spine of the design):** an **engine never imports the registry or the stores**.
It's handed the app's flows, metrics and node definitions when it's made (`engine/app.ts`, which
`stores/engineApp.ts` fills in), and its executors and lifecycle hooks after
(`composables/useExecutionEngine.ts`). ESLint holds it to that. `services/engine.ts` keeps the one engine
the page runs. The Rust core's hosts (`engine/hybrid/host/`) are the exception by design: they join the
core to the app's services. This keeps the dependency graph acyclic and HMR fan-out bounded. The one place this tension surfaces is
the eager glob + Vue components — handled by the `nodeTypeIds` leaf (below) and enforced by the
`node-import-hygiene` guard test.

**Declaration and behaviour are apart.** What the editor, the files and the panels need of a node is
its declaration, in the app. What it does is written twice: in Rust (`native/`), which is what runs,
and in TypeScript (`packages/engine-ts`), which the app fetches only when it has to run one: on the
TypeScript engine, for a type set to run in TypeScript, or when the core couldn't load. The vectors the
TypeScript tests record keep the two the same. A new node, and any custom one, has its executor in its
`node.ts` and runs in the page beside the Rust ones.

**Custom nodes** (`services/customNodes/`) come from a `NodeSource`: the desktop app's folder (`local`:
the person's own), or what was added in this browser (`community`: shown, with its code and what it
declares, and accepted, before any of it runs). The loader makes either the same `defineNode` spec a
built-in is. When one comes or goes, `flows.nodeTypeChanged` turns its nodes into it, or into placeholders.

---

## 1. Node registry — auto-discovery by glob (no central edits)

Since Phase 6, adding or editing a built-in node means touching **one folder**. There is no central
registration list.

```ts
// registry/nodeRegistry.ts
const modules = import.meta.glob<NodeDeclaration>('./**/node.ts', { eager: true, import: 'default' })
// Fails LOUDLY at import (CI-caught) on a missing default export or a duplicate id.
export const nodeSpecs, colocatedNodeIds, colocatedDefinitions
```

- **`allNodes.ts`** is their definitions, the list the palette and stores read. It also adds the drop-in
  categories (`registry/<cat>/category.ts`) to the store's.
- **`engine/tsNodes.ts`** (`provideBuiltins`) registers the executors that are in a `node.ts`, and tells
  the engine where the rest are: `packages/engine-ts`, a chunk of its own, imported the first time a
  graph needs one of its nodes. The frame waits for it. If it can't be fetched, those nodes say so and
  the next Play tries again.
- **`registry/components.ts`** derives the Vue Flow `nodeTypes` map and the `CUSTOM_NODE_TYPE_IDS`
  set from the definitions that carry a `component`.

See [NODE_SPEC.md](./NODE_SPEC.md) for the `defineNode` / `NodeDefinition` contract and the guard
tests (registry, import-hygiene, integrity, public-exports, custom-node-components).

### The `nodeTypeIds` cycle-breaker

The eager glob loads every `node.ts` at boot, and a bespoke-component `node.ts` imports its `.vue`,
which imports `@/stores/flows`. Historically `flows` imported `CUSTOM_NODE_TYPE_IDS` from
`components.ts`, closing the load-time cycle `flows → components → allNodes → nodeRegistry (mid-glob)`.
The fix: a leaf `registry/nodeTypeIds.ts` (imports **nothing**) — `allNodes.ts` pushes the
component-id set into it (`setCustomNodeTypeIds`), and `flows.ts` reads `isCustomNodeTypeId` — severing
the sole `stores → registry` edge. `components.ts` still owns `CUSTOM_NODE_TYPE_IDS`/`nodeTypes` for
UI + the public contract.

---

## 2. Execution engine — per-frame push loop with injected behavior

`engine/ExecutionEngine.ts` runs a **per-frame requestAnimationFrame loop**: topological order,
propagate outputs → inputs, coerce each value to the target port's declared type at the boundary,
call each node's executor `(ctx) => Map`. Every node runs every frame. (A change-driven "dirty
mode" that skipped unchanged pure math nodes was built and removed in 1.15: it could only skip
nodes costing microseconds, so it bought nothing measurable. Roadmap decision 33.)

```ts
interface ExecutionContext {          // built per node, per frame
  nodeId; inputs; controls; definition; deltaTime; totalTime; frameCount
  num/bool/str/trig/level(...)         // typed, coercing, NaN-guarded accessors
}
type NodeExecutorFn = (ctx) => Map<string, unknown> | Promise<Map<string, unknown>>
```

Executors are **functional** (not class-based `BaseNodeExecutor` — that older design was never built
this way). `deferred: true` nodes are fire-and-latch (don't block the frame). The engine surfaces a
read-side `error` latch on the node badge.

Wiring happens once, by injection:

```ts
// composables/useExecutionEngine.ts
provideBuiltins(engine)   // engine/tsNodes.ts: the executors here, and where to fetch the rest
engine.registerLifecycles(collectedLifecycles())   // the generic cleanup loop
```

---

## 3. Lifecycle & state — `defineNodeState`

Per-node state lives in `defineNodeState` stores that **self-register** their gc/dispose into a
module-level lifecycle list (`engine/nodeState.ts`). The engine drains it generically:

```ts
for (const l of this.lifecycles) l.gc(validNodeIds)   // on graph update
for (const l of this.lifecycles) l.disposeAll()       // on stop()
for (const l of this.lifecycles) l.endFrame?.() / l.onStart?.()
```

This replaced ~23×3 hand-wired call sites in the engine and made the "forgotten cleanup = resource
leak" bug class structurally impossible — a stateful node touches only its own module. The engine
stores the collected array *by reference*, so late (eager-glob) registrations are still seen, and it
never imports `nodeState.ts` (acyclic). `defineLifecycle` covers non-per-node cleanup (service
singletons, message-bus flush). Guarded by `engine-leak.test.ts` + `executor-gc.test.ts`.

---

## 4. Register-once subsystems (protocols · models · connections)

Shared dependencies are **register-once declarations referenced by name**, each auto-discovered like
nodes:

- **Connection protocols** — `services/connections/`: a `ConnectionManager` data-driven registry;
  protocols (CLASP, MQTT, WebSocket, HTTP, OSC, BLE, AI Endpoint) are declarations, resolved via
  `ctx.connection<Handle>()`, which also connects one that isn't yet. Security-hardened:
  capability-scoped, user-approved access with a trust tier (`services/security/`) — the broker
  holds the secret, the node gets a scoped handle (see SECURITY_MODEL).
- **A connection's secrets** — `secretPlaces.ts` is the one list of where they are (a password field, a
  header, a login in an address, a request template). Hiding them from the editors
  (`redactSecrets.ts`), asking about them on export (`exportSecrets.ts`) and encrypting them where
  flows are stored on the desktop (`sealedSecrets.ts`, `src/main/secrets.ts`) all go by it, so a new
  kind of secret is added there and nowhere else.
- **AI models** — `services/ai/`: `defineModel` specs feed a model registry; a node's `models`
  declaration auto-appends standardized `loading/progress/done/error` outputs + a populated `model`
  select, and a shared `runModelInference` runs the fire-and-latch pattern (transformers.js / WebLLM
  / MediaPipe families behind a uniform adapter; workers under `services/worker` + `services/ai`).

---

## 5. State management (Pinia stores)

- **`flows`** — the active graph (nodes/edges), node-type resolution (`isCustomNodeTypeId` via the
  leaf), persistence/rehydration, undo integration.
- **`nodes`** — the definition registry surface + search; the `NodeDefinition`/`UISchema`/`WidgetType`
  types live here.
- **`runtime`** — execution status, per-node metrics/fps, error surfacing.
- **`ui`**, **`history`** (undo/redo), **`connections`**, **`assets`**. `ui` also carries what the rest of the app asks of the
  editor (a node to add, an example to open): each ask brings the editor to the front, and it takes them
  once its canvas is on screen.

Perf discipline (EXTENSIBILITY amendment 6): selection/hover state is CSS-driven, not Pinia; cosmetic
edits (move/rename/recolor) are decoupled from execution.

---

## 6. Custom UI rendering

Three tiers, chosen per node (see NODE_SPEC.md §Custom UI):

1. **BaseNode auto-layout** — default (ports + declarative controls), no `ui`/`component`.
2. **Declarative `ui` schema** — rendered by one `<NodeView>` interpreter on canvas + panel; a closed
   widget enum (live: `slider/number/toggle/select/text/color` + `knob/xy/eq/env/wave/readout/asset/
   connection`; reserved-not-yet-rendered: `piano/gamepad/curve/gradient/image/button`).
3. **`component` escape hatch** — `markRaw(MyNode)` on the definition, for raw-input capture, live
   canvas/video/scope surfaces, code editors, or the emulator. `components.ts` derives routing from it.

Connections render with data-type-styled lines (color/width/dash per `DataType`) with active-flow
animation.

---

## 7. Persistence & file format

Flows persist to IndexedDB (Dexie, DB `latch`, `services/database.ts`) and export to the documented
`.latch` v2 format (`services/fileFormat.ts`; FILE_FORMAT_SPEC). The format is the strategic
centerpiece: stable opaque node ids, deterministic key order, **positions/colors separated from
logic** (diff-friendly), export + import validation, and node-data `version`/`migrate` so old saves
degrade gracefully (missing node type → placeholder, never a drop). Assets live in
`services/assets` + the `assets` store.

---

## 8. Platform abstraction

`utils/platform.ts` + `services/*` abstract web vs Electron capabilities (serial/BLE/MIDI/OSC/native
audio/filesystem/GPU). A node declares abstract needs via `requires: NodeRequirement[]`; the palette
disables an unavailable node and services preflight (mic permission, model download) without bespoke
per-node code. `webFallback` names an alternate id when a node can't run on web.

---

## Performance guidelines

- **Render:** only-render-visible-elements on the canvas; CSS transforms for node position; CSS-driven
  selection/hover; decouple cosmetic edits from execution; profile at 500+ nodes (Vue Flow inherits
  React Flow's re-render tendencies).
- **Execution:** mark heavy async work `deferred`; offload
  to workers (`services/worker`, ai/opencv workers); pool audio buffers / reuse textures.
- **Memory:** `defineNodeState` with a `dispose` for every Tone node / socket / worker / texture;
  bounded undo history; lazy-load large assets/models.

---

## Security

- **Electron:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, preload bridge.
- **Register-once subsystems:** capability-scoped + user-approved + trust-tiered — never a blanket
  credential handoff (the web sandbox stops `fs`/`exec` but not `fetch`-to-attacker). See
  SECURITY_MODEL.
- **Code/function nodes:** in the page they're restricted (the host's globals are shadowed), not sandboxed, so code in
  an imported flow stays off until the person trusts it. The native player runs them in QuickJS, with memory and time limits.

---

## Related documents

- [Node Specification](./NODE_SPEC.md)
- [Extensibility Architecture](../agents/plans/EXTENSIBILITY_ARCHITECTURE_2026-06-28.md) — design + foolproofing risk register
- [Roadmap](../agents/plans/ROADMAP_2026-06-28.md) · [Policies](../agents/plans/POLICIES_2026-06-28.md)
- [File Format Spec](../agents/plans/FILE_FORMAT_SPEC_2026-06-28.md) · [Security Model](../agents/plans/SECURITY_MODEL_2026-06-28.md)
- [Declarative UI / NodeView design](../agents/plans/DECLARATIVE_UI_NODEVIEW_DESIGN_2026-07-01.md)
- [HANDOFF](../agents/HANDOFF.md) — running session log
