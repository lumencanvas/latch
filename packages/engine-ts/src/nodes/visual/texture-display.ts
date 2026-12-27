import { defineNode } from '@/engine/defineNode'
import * as THREE from 'three'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { defineNodeState } from '@/engine/nodeState'
import declaration from '@/registry/visual/texture-display/node'

/** Per-node display canvas + last refresh time; freed on delete / Stop. */
const displayState = defineNodeState<{ canvas: HTMLCanvasElement; at: number }>({
  label: 'texture-display',
  dispose: (st) => {
    st.canvas.width = 0
    st.canvas.height = 0
  },
})

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const texture = ctx.inputs.get('texture') as THREE.Texture | null

  const outputs = new Map<string, unknown>()

  if (!texture) {
    outputs.set('_display', null)
    return outputs
  }

  // A raw canvas (e.g. Render 3D's output) displays as-is
  const raw = texture as unknown
  if (raw instanceof HTMLCanvasElement) {
    outputs.set('_display', raw)
    return outputs
  }
  if (!(raw instanceof THREE.Texture)) {
    outputs.set('_display', null)
    return outputs
  }

  // Render into a per-node 2D canvas. This used to target the renderer's own internal WebGL
  // canvas: renderToCanvas needs a 2D context, which a WebGL canvas can't give, so it bailed and
  // `_display` showed whatever the shared canvas last held (another node's frame, or nothing).
  const st = displayState.getOrCreate(ctx.nodeId, () => ({ canvas: document.createElement('canvas'), at: -Infinity }))
  const now = performance.now()
  // Preview only: cap the (GPU-readback) refresh like the on-screen previews do.
  if (now - st.at >= 1000 / 30) {
    st.at = now
    const img = texture.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | null
    const w = img?.videoWidth || img?.width || 512
    const h = img?.videoHeight || img?.height || 512
    if (st.canvas.width !== w) st.canvas.width = w
    if (st.canvas.height !== h) st.canvas.height = h
    getThreeShaderRenderer().renderToCanvas(texture, st.canvas)
  }

  outputs.set('_display', st.canvas)
  return outputs
}

export default defineNode({ ...declaration, executor })
