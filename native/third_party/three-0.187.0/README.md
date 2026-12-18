# three.js 0.187.0's node renderer, for three.c's runtime program builder

`three.core.js`, `three.webgpu.js` and `three.tsl.js` from the npm package `three@0.187.0`
(`https://registry.npmjs.org/three/-/three-0.187.0.tgz`, the release LATCH's app ships and the
one three.c's builder pins; npm integrity
`sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==`),
unchanged. MIT, `LICENSE`.

latch-three embeds them (`crates/latch-three/src/builder.rs`): when a scene needs a material
state three.c's program table lacks, three.c runs this three.js in an embedded QuickJS
(`third_party/quickjs`) to capture the program r187 would draw it with, once per state.
