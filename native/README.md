# native/: LATCH's Rust core

The start of the Rust rework (`docs/agents/plans/RUST_REWORK_PLAN_2026-12.md`). This is phase N0:
the parity harness, the value layer and the first five nodes. Nothing in the app uses it yet.

## How the two sides stay one behaviour

1. **TypeScript records.** With `LATCH_VECTORS=<dir>`, every `runNode` / `runFrames` call in the
   unit tests records its inputs, controls, timing and outputs (`tests/helpers/vectorRecorder.ts`).
   `tests/unit/vectors/grid.test.ts` adds a generated grid per node: each input over awkward values
   (`'3abc'`, `' 4 '`, `NaN`, `-0`, `1e21`, `null`, arrays, objects), each control over its range
   and off-type values, and 12-frame sequences with uneven `deltaTime` and toggling triggers.
   `tests/unit/vectors/semantics.test.ts` writes a table of JavaScript conversions (`Number(v)`,
   `parseFloat`, `String(v)`, `JSON.stringify`, `+`, `ctx.num/bool/str`).
2. **Rust replays.** `cargo test` runs every recorded frame through the native executor. Numbers
   must match bit for bit, except where a node passes through `sin`, `pow` and the like: V8 has its
   own fdlibm port, so those nodes allow a few ulps (set per node in `REGISTRY`). Strings and
   structures must be equal.
3. **CI does both.** The Unit Tests job records, and the Native Replay job replays. Changing a
   ported node's TypeScript behaviour fails the replay until the Rust side matches.

Only nodes listed in `ported.json` are recorded. A test asserts the list equals the Rust registry.

## Run it

```bash
LATCH_VECTORS=$PWD/native/vectors npm run test:unit        # or just the grid:
LATCH_VECTORS=$PWD/native/vectors npx vitest run tests/unit/vectors
cd native && cargo test -- --nocapture                     # prints the coverage table
```

The replay writes `vectors/coverage.json`: per node, the frames that were exact, within ulps, or
different, and the cases it skipped. A case is skipped when it read the clock or `Math.random`
(`impure`), when another node type used the same node id first (`dirty`), or when a value can't be
written as JSON (`opaque`). `LATCH_VECTORS_NODES=all` records every node, ported or not.

## Port a node

1. Write `crates/latch-nodes-pure/src/<category>/<id_with_underscores>.rs` from the node's
   `node.ts`, line for line. Use `ctx.num/bool/str/trig` where the TypeScript does, and
   `ctx.control_or` / `latch_value` for raw `(ctx.controls.get(x) as number) ?? d` reads, so a
   string control takes part in JavaScript's `-` and `+` as it does in the browser.
2. Add it to `REGISTRY` in `src/lib.rs` and its id to `ported.json` (both sorted).
3. Record and replay. Fix differences on the Rust side; a difference that looks like a TypeScript
   bug gets fixed there first, with a test, and recorded again.

## Layout

| Crate | Holds |
|---|---|
| `latch-value` | `Value` (undefined, null, bool, f64, string, array, ordered object), JavaScript's conversions, `JSON.stringify`, the vectors' tagged JSON |
| `latch-core` | The executor contract: `Ctx` (`engine/context.ts`), the `Node` trait, rising-edge state |
| `latch-defs` | Every node's ports, controls and data version, from `defs/nodes.json` (written by `npm run docs:native`; a test fails while it's stale) |
| `latch-nodes-pure` | The ported nodes and the replay tests |

The toolchain is pinned in `rust-toolchain.toml`.
