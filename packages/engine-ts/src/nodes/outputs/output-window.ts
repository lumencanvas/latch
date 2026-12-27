import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { updateOutputSurface } from '@/services/output/surface'
import { isOutputWindowOpen } from '@/services/output/windows'
import { canvasTextureCache } from '../../shared/visual/shared'
import declaration from '@/registry/outputs/output-window/node'

const executor = (ctx: ExecutionContext) => {
  const input = ctx.inputs.get('texture') as THREE.Texture | HTMLCanvasElement | null | undefined
  // The window draws this node's output surface (E9), filled here once per frame.
  if (input instanceof THREE.Texture) {
    updateOutputSurface(ctx.nodeId, input)
  } else if (input instanceof HTMLCanvasElement) {
    const key = `canvas_${ctx.nodeId}`
    const renderer = getThreeShaderRenderer()
    let tex = canvasTextureCache.get(key)
    if (!tex) {
      tex = renderer.createTexture(input)
      canvasTextureCache.set(key, tex)
    } else {
      renderer.updateTexture(tex, input)
    }
    updateOutputSurface(ctx.nodeId, tex)
  } else {
    updateOutputSurface(ctx.nodeId, null)
  }
  return new Map<string, unknown>([['open', isOutputWindowOpen(ctx.nodeId)]])
}

export default defineNode({ ...declaration, executor })
