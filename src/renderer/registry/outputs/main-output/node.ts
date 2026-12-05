import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import * as THREE from 'three'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { gcOutputSurfaces, updateOutputSurface } from '@/services/output/surface'
import { defineLifecycle, defineNodeState } from '@/engine/nodeState'
import { holdScreenAwake } from '@/services/output/wakeLock'
import { canvasTextureCache } from '../../visual/shared'

import { markRaw } from 'vue'
import MainOutputNode from './MainOutputNode.vue'

const definition: NodeDefinition = {
  id: 'main-output',
  component: markRaw(MainOutputNode),
  name: 'Main Output',
  version: '1.0.0',
  category: 'outputs',
  description: 'Final output viewer with large preview',
  icon: 'monitor-play',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  outputs: [],
  controls: [
    {
      id: 'keepAwake', type: 'toggle', label: 'Keep Screen Awake', default: false,
      description: 'Stop the display sleeping while the flow plays (installations, kiosks). Not in the desktop app.',
    },
  ],
  tags: ['main output', 'output', 'screen', 'projector', 'display', 'render', 'final', 'master', 'preview'],
  info: {
    overview: 'Displays the final texture output as a large preview. Use this as the terminal node in any visual pipeline to see what your flow produces. Every flow that generates visuals should end with one of these.',
    tips: [
      'Only one Main Output is needed per flow since additional instances will overwrite each other.',
      'Connect a blend node before this to layer multiple texture sources together.',
      'Drag or touch the preview to steer shaders: it feeds iMouse in Shadertoy\'s format. Move the node by its header.',
      'Under the preview: record, keep the screen awake, Fullscreen (the output alone, Esc to leave) and Perform (the output beside the Control Panel, fullscreen, Esc to return).',
    ],
    pairsWith: ['shader', 'blend', 'webcam', 'texture-display', 'render-3d'],
  },
}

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

// Surfaces keep their last frame through Stop; free them when their node is deleted.
defineLifecycle({ label: 'output-surface', gc: gcOutputSurfaces })

export default defineNode({ definition, executor })
