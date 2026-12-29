# Custom nodes

Each folder is a package, as the desktop app's `custom-nodes/` folder holds them: a
`definition.json` (the node's id, ports and controls) and one executor.

| Package | Executor | What it shows |
|---|---|---|
| `scale-ts` | `executor.ts` | TypeScript: types are stripped as Node's `stripTypeScriptTypes` strips them |
| `smooth-rs` | `executor.wasm`, built from Rust | A Rust node through `latch-node-sdk`, its struct the node's state |

`mixed.latch` wires them together: an LFO into Scale (TypeScript) into Smooth (Rust).

```sh
# Smooth's executor.wasm, from its Rust (once; the wasm32 target: rustup target add wasm32-unknown-unknown)
(cd smooth-rs && cargo build --release --target wasm32-unknown-unknown \
  && cp target/wasm32-unknown-unknown/release/smooth.wasm executor.wasm)

# Run the flow with these nodes
cargo run -p latch-cli -- run examples/custom-nodes/mixed.latch --nodes examples/custom-nodes --frames 5
```

An `executor.js` works as it does in the app: `export default function (ctx) { … }` returning a
`Map` (or an object) of outputs. See `native/crates/latch-custom` for the rules each kind follows
and the WebAssembly ABI (which any language can write; `latch-node-sdk` writes it for Rust).
