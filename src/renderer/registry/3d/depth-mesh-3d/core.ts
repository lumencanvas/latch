import { lazyModule } from '@/engine/lazyModule'
import type { DepthMesh } from '@hackbuild/depth-mesh'

/**
 * `@hackbuild/depth-mesh` (the maintainer's package, MIT): a Rust wasm core for depth to point
 * clouds and closed relief solids, with STL and PLY writers. Loaded with the first Depth to 3D
 * node; the 57 KB wasm is served with the app (Vite emits it as an asset), not inlined as base64.
 */
export interface DepthMeshCore {
  mod: typeof import('@hackbuild/depth-mesh')
  dm: DepthMesh
}

export const depthMeshCore = lazyModule<DepthMeshCore>('the Depth to 3D core', async () => {
  const [mod, wasm] = await Promise.all([
    import('@hackbuild/depth-mesh'),
    import('@hackbuild/depth-mesh/depth-mesh.wasm?url'),
  ])
  return { mod, dm: await mod.loadDepthMesh({ url: wasm.default }) }
})
