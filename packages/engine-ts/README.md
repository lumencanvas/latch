# The TypeScript engine's nodes

Every built-in node's executor in TypeScript. The Rust core (`native/`) has its own of each, and it's
what the app runs; these are what runs when it doesn't.

## When the app uses it

It's one chunk of the build, fetched when an engine first needs a node from it:

- the page runs the TypeScript engine (`?engine=ts`),
- a node type is set to run in TypeScript (**Runs in** in the Properties panel, kept on this machine),
- the core couldn't load, or met a flow it can't run.

A page on the core with none of those never downloads it. `src/renderer/engine/tsNodes.ts` is the only
app file that imports it, and ESLint holds the app to that.

## What's in it

| Folder | What |
|---|---|
| `src/index.ts` | `nodes` and `executors`, by node type |
| `src/nodes/<category>/<id>.ts` | One node: the app's declaration with its executor. A folder of the same name beside it holds what only that node uses |
| `src/shared/<category>/` | What a category's nodes share: their state, their helpers |
| `src/executors/` | Executors written several to a file (logic and utility nodes, timing, CLASP, OpenCV…) |
| `src/services/`, `src/utils/` | What only these nodes use: the MIDI file writer, the printer and Muse adapters, the pattern parser |

What stays in the app (`src/renderer`), because it's the same on either engine:

- the node's **declaration**: `registry/<category>/<id>/node.ts` has its ports, controls, `info`,
  buttons (`actions`) and `migrate`, and its Vue component is beside it;
- its **tests and stories**: `node.test.ts` runs the executor here; `node.vectors.ts` is recorded and
  replayed against the Rust one;
- the **services** both engines' nodes reach: the renderers, the audio context, the AI worker, the
  connections. The core gets to them through `engine/hybrid/host/`.

## Changing a node

Change the executor here and the Rust one in `native/crates/`, then record the vectors again
(`CLAUDE.md`, *Working conventions*): CI replays them against the Rust executor and fails while the two
differ.

A node can also keep its executor in its `node.ts`, and then needs no file here. That's how a new
TypeScript node starts (`npm run new-node`), and how custom nodes always are.
`tests/unit/registry/engine-kit.test.ts` checks that each built-in has its executor in one of the two
places, and not in both.

## Another engine

An engine is an `ExecutionEngine` (`src/renderer/engine/`), added with `registerEngine` in
`engine/engines.ts`. `create(app)` is handed the app it runs in: its flows, its metrics and its node
definitions (`engine/app.ts`). It gets the nodes with `provideBuiltins(engine)`, or from a source of its own
with `engine.provideExecutors({ has, deferred, load })`.
