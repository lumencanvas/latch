# Dependency stubs

`@huggingface/transformers` hard-depends on `onnxruntime-node` and `sharp`, native packages
that are only used by its Node.js build. LATCH runs transformers in the browser
(`transformers.web.js`, which never imports either), so `package.json` points both at these
empty local packages via `dependencies` + `overrides`:

- `npm install` works on platforms those binaries don't support (Android/Termux — issue #1).
- Installs and the desktop package drop ~300 MB of unused native binaries.

If LATCH ever needs transformers in Node (e.g. a server-side script), remove the override.

`onnxruntime-common` is a direct dependency, pinned exactly, because `transformers.web.js`
imports it without declaring it — it used to be hoisted only through the real `onnxruntime-node`.
It takes only `Tensor` from it; the `onnxruntime-web/webgpu` bundle it runs on carries its own
copy of common. Keep it on the same minor as the `onnxruntime-web` that transformers pins
(1.31 for transformers 4.3.2: `onnxruntime-common@1.31.1`). The stub's own version string
doesn't matter.
