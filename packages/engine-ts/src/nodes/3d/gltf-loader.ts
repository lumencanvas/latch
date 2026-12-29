import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { modelFormatOf, type ModelFormat } from '@/services/visual/modelFormat'
import { loadModelFile } from '@/services/visual/sceneFiles'
import { nodeObjects, loadedGLTFs, loadedGLTFUrls, gltfLoadState } from '../../shared/3d/shared'
import { disposeGLTFGroup } from '@/services/visual/disposeModel'
import declaration from '@/registry/3d/gltf-loader/node'

function applyTransform(ctx: ExecutionContext, group: THREE.Object3D): void {
  const posX = (ctx.inputs.get('posX') as number) ?? (ctx.controls.get('posX') as number) ?? 0
  const posY = (ctx.inputs.get('posY') as number) ?? (ctx.controls.get('posY') as number) ?? 0
  const posZ = (ctx.inputs.get('posZ') as number) ?? (ctx.controls.get('posZ') as number) ?? 0
  const scale = (ctx.controls.get('scale') as number) ?? 1
  group.position.set(posX, posY, posZ)
  group.scale.setScalar(scale)
}

// Fire-and-latch: the executor used to `await` the whole GLTF download+parse, and the engine
// awaits non-deferred executors — so loading a model froze EVERY node's frame loop for the
// duration, and a failing URL re-requested (and re-froze) every frame. Now the load runs in
// the background (one per URL), errors latch until the URL changes, and pos/scale track their
// inputs every frame (they were applied only once, at load).
const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const url = (ctx.inputs.get('url') as string) || (ctx.controls.get('url') as string) || ''
  const picked = ctx.controls.get('file')
  const file = !url && typeof picked === 'string' ? picked : ''
  const chosen = ctx.str('format', 'auto')
  const format: ModelFormat = chosen === 'auto' ? (modelFormatOf(url) || 'gltf') : (chosen as ModelFormat)
  // Loaded per URL (or file) and format: switching either loads again.
  const key = file ? `${chosen}|file:${file}` : `${format}|${url}`
  const outputs = new Map<string, unknown>([['clips', []]])

  if (!url && !file) {
    outputs.set('object', null)
    outputs.set('loading', false)
    outputs.set('error', 'No URL or file')
    return outputs
  }

  const existingGltf = loadedGLTFs.get(ctx.nodeId)
  if (existingGltf && loadedGLTFUrls.get(ctx.nodeId) === key) {
    applyTransform(ctx, existingGltf)
    outputs.set('clips', existingGltf.animations.map((a) => a.name))
    outputs.set('object', existingGltf)
    outputs.set('loading', false)
    outputs.set('error', null)
    return outputs
  }

  let req = gltfLoadState.get(ctx.nodeId)
  if (!req || req.url !== key) {
    // URL changed - dispose old GLTF before loading the new one
    if (existingGltf) {
      existingGltf.parent?.remove(existingGltf)
      disposeGLTFGroup(existingGltf)
      loadedGLTFs.delete(ctx.nodeId)
      loadedGLTFUrls.delete(ctx.nodeId)
      nodeObjects.delete(ctx.nodeId)
    }
    const token = { url: key, error: null as string | null }
    req = token
    gltfLoadState.set(ctx.nodeId, token)
    const nodeId = ctx.nodeId
    loadModelFile({ url, file, format: file ? chosen : format })
      .then((group) => {
        // Superseded by a newer URL, or the node was deleted / engine stopped meanwhile
        if (gltfLoadState.get(nodeId) !== token) {
          disposeGLTFGroup(group)
          return
        }
        loadedGLTFs.set(nodeId, group)
        loadedGLTFUrls.set(nodeId, key)
        nodeObjects.set(nodeId, group)
      })
      .catch((error) => {
        if (gltfLoadState.get(nodeId) === token) {
          token.error = error instanceof Error ? error.message : 'Failed to load the model'
        }
      })
  }

  outputs.set('object', null)
  outputs.set('loading', req.error === null)
  outputs.set('error', req.error)
  return outputs
}

export default defineNode({ ...declaration, executor })
