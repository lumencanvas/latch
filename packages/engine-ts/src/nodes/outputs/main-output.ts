import { defineNode } from '@/engine/defineNode'
import * as THREE from 'three'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { updateOutputSurface } from '@/services/output/surface'
import { defineNodeState } from '@/engine/nodeState'
import { holdScreenAwake } from '@/services/output/wakeLock'
import { canvasTextureCache } from '../../shared/visual/shared'
import declaration from '@/registry/outputs/main-output/node'

/** A node's hold on the screen wake lock while Keep screen awake is on; released on Stop and delete. */
export const keepAwakeState = defineNodeState<() => void>({ label: 'main-output-awake', dispose: (release) => release() })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  if (ctx.bool('keepAwake', false)) {
    if (!keepAwakeState.has(ctx.nodeId)) keepAwakeState.set(ctx.nodeId, holdScreenAwake())
  } else {
    keepAwakeState.delete(ctx.nodeId)
  }

  const textureInput = ctx.inputs.get('texture') as THREE.Texture | HTMLCanvasElement | null

  const outputs = new Map<string, unknown>()

  if (!textureInput) {
    outputs.set('_input_texture', null)
    updateOutputSurface(ctx.nodeId, null)
    return outputs
  }

  // Handle different input types
  let outputTexture: THREE.Texture

  if (textureInput instanceof THREE.Texture) {
    // Three.js texture - pass through directly for PixiJS display
    outputTexture = textureInput
  } else if (textureInput instanceof HTMLCanvasElement) {
    // Canvas element - convert to Three.js texture
    const renderer = getThreeShaderRenderer()
    const cacheKey = `canvas_${ctx.nodeId}`
    let cachedTexture = canvasTextureCache.get(cacheKey)

    if (!cachedTexture) {
      cachedTexture = renderer.createTexture(textureInput)
      canvasTextureCache.set(cacheKey, cachedTexture)
    } else {
      // Update the existing texture with new canvas content
      renderer.updateTexture(cachedTexture, textureInput)
    }
    outputTexture = cachedTexture
  } else {
    // Unknown type - return null
    outputs.set('_input_texture', null)
    updateOutputSurface(ctx.nodeId, null)
    return outputs
  }

  outputs.set('_input_texture', outputTexture)
  // One full-resolution GPU copy per frame into the output surface (E9); the preview, the
  // Control Panel and output windows draw from it.
  updateOutputSurface(ctx.nodeId, outputTexture)
  return outputs
}

export default defineNode({ ...declaration, executor })
