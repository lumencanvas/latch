# Cubism Web Framework (vendored)

Live2D's [Cubism Web Framework](https://github.com/Live2D/CubismWebFramework), tag **5-r.4**
(commit `8df84780f2aa1298f3b30965cdae143e049f3c8e`, 2025-05-15), under the Live2D Open Software
License (`LICENSE.md`). The Live2D node (`registry/characters/live2d`) draws models with it.

- Every `.ts` file is upstream's `src/` file with one line added on top, `// @ts-nocheck`. Nothing
  else is changed: `diff <(tail -n +2 x.ts) upstream/src/x.ts` is empty for each.
- `tsconfig.json` here is ours: it makes Vite compile these files with class fields assigned, as
  upstream's build does (`useDefineForClassFields: false`).
- Cubism Core, which it runs on, isn't open source and isn't in that repository:
  `public/vendor/live2d/core/live2dcubismcore.min.js` is Core **5.1.0**, Live2D's file from
  `https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js`, taken 2026-12-05,
  SHA-256 `25ae938cb4fe282ce189b357bcc97e603d1e1f7ec78bf04150d401c23cdc792f`. Its header calls it
  "Redistributable Code" under the Live2D Proprietary Software License Agreement.

## Why 5-r.4

From 5-r.5-beta.1 (2025-08) the Framework calls a newer Core (6.x: `csmGetMocVersion` with one
argument, `getRenderOrders`, blend modes). Live2D's CDN still serves Core 5.1.0; Core 6 comes
only in the Cubism SDK for Web download. 5-r.4 is the last Framework for Core 5.1, and reads every
model up to Cubism 5.2 (5.3's new blend modes need Core 6).

To move to 5-r.5 or later: put Core 6's `live2dcubismcore.min.js` from the SDK in
`public/vendor/live2d/core/`, check out the Framework tag and run

    node scripts/vendor-cubism-framework.mjs <checkout> <tag>

then adapt `registry/characters/live2d/runtime.ts` (5-r.5 moved the per-frame update into
`CubismUpdateScheduler` updaters and loads its shaders from files) and update this file.
