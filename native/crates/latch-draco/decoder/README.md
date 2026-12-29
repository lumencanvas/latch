# Google's Draco decoder

`draco_decoder.wasm` is the decoder the app's glTF loader runs: glTF's build of
[Draco](https://github.com/google/draco) (Apache-2.0, `LICENSE`), as three.js 0.187 ships it
(`three/examples/jsm/libs/draco/gltf/`). `tests/unit/native/draco.test.ts` checks that it's still
three's file, and that `src/abi.rs` has its functions' names right. When three's changes, copy the new
one here and run that test: it prints what to change.
