import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { modelFormatOf, type ModelFormat } from '@/services/visual/modelFormat'
import { nodeObjects, loadedGLTFs, loadedGLTFUrls, disposeGLTFGroup, gltfLoadState } from '../shared'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { assetStorage } from '@/services/database'
import { isSampleId, sampleById } from '@/services/assets/samples'

const definition: NodeDefinition = {
  id: 'gltf-loader',
  name: '3D Model',
  version: '1.0.0',
  category: '3d',
  description: 'Loads a 3D model from a URL: glTF/GLB, OBJ, FBX or USD/USDZ, with its animations',
  icon: 'file-box',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'The names of the model\'s animations (for a Clip Player)' },
  ],
  controls: [
    { id: 'url', type: 'text', label: 'URL', default: '' },
    { id: 'file', type: 'asset-picker', label: 'or a file', default: null, description: 'A model from your library, or a sample (the robot, the dog…); a URL overrides it', props: { assetType: 'all', samples: 'model' } },
    {
      id: 'format', type: 'select', label: 'Format', default: 'auto', description: 'Auto reads it from the end of the URL (.glb, .gltf, .obj, .fbx, .usdz); choose one when the URL doesn\'t say',
      props: { options: [{ value: 'auto', label: 'Auto' }, { value: 'gltf', label: 'glTF / GLB' }, { value: 'obj', label: 'OBJ' }, { value: 'fbx', label: 'FBX' }, { value: 'usd', label: 'USD / USDZ' }] },
    },
    { id: 'posX', type: 'number', label: 'Position X', default: 0 },
    { id: 'posY', type: 'number', label: 'Position Y', default: 0 },
    { id: 'posZ', type: 'number', label: 'Position Z', default: 0 },
    { id: 'scale', type: 'number', label: 'Scale', default: 1, props: { min: 0.001, max: 100 } },
  ],
  tags: ['gltf', 'glb', 'obj', 'fbx', 'usdz', 'usd', 'model', 'mesh', 'import', '3d', 'load', 'asset', 'animation', 'gltf loader'],
  info: {
    overview: 'Loads a 3D model from a URL, your library or the samples (a robot, a dog, Boxy…) and outputs it as a scene object: glTF or GLB (the best choice), OBJ, FBX or USD/USDZ. Format Auto reads the type from the end of the URL. Models with animations list them in Clips; a Clip Player plays them. Loading is true while it downloads, and Error says what went wrong.',
    tips: [
      'Use the scale control to normalize models that were exported at different unit scales.',
      'Clips into a Clip Player\'s Clip picks an animation by name; wire the Object through the Clip Player to Scene 3D.',
      'Host GLB files on a CORS-enabled server or use local file paths in Electron.',
    ],
    pairsWith: ['scene-3d', 'transform-3d', 'material-3d', 'group-3d', 'clip-player'],
  },
}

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
/** A library file or sample as a URL to load, and its format when Auto (from its file name). */
async function resolveFile(id: string, chosen: string): Promise<{ href: string; format: ModelFormat }> {
  const href = await assetStorageManager.getAssetUrl(id)
  if (!href) throw new Error("the file isn't in this browser's library")
  const name = isSampleId(id) ? sampleById(id)?.file ?? '' : (await assetStorage.getById(id))?.name ?? ''
  return { href, format: chosen === 'auto' ? modelFormatOf(name) || 'gltf' : (chosen as ModelFormat) }
}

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
    ;(file ? resolveFile(file, chosen) : Promise.resolve({ href: url, format }))
      .then(({ href, format: f }) => getThreeRenderer().loadModel(href, f))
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

export default defineNode({ definition, executor })
