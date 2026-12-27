import { defineNode } from '@/engine/defineNode'
import { updateAvatars } from '@/services/visual/avatars'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { PostFx, readPostFx, hasEffects, withToneMapping } from '@/services/visual/postfx'
import { dropXRView, setXRView, xrPresenting, xrStatus } from '@/services/visual/xrSession'
import declaration from '@/registry/3d/render-3d/node'

/** Per-node output canvas (copy of the shared renderer canvas). Freed on delete / Stop. */
const outputCanvases = defineNodeState<HTMLCanvasElement>({
  label: 'render-3d-output',
  dispose: (canvas) => {
    canvas.width = 0
    canvas.height = 0
  },
})

/** Per-node effect composer (its render targets live in the shared 3D context). Freed on delete / Stop. */
const composers = defineNodeState<PostFx>({
  label: 'render-3d-postfx',
  dispose: (fx) => fx.dispose(),
})

/**
 * Nodes whose scene and camera an XR session could show (Stop and delete end a session they
 * present), with the last texture and depth they put out: held while a session runs.
 */
const xrViews = defineNodeState<{ texture: unknown; depth: unknown }>({
  label: 'render-3d-xr',
  dispose: (_v, nodeId) => dropXRView(nodeId),
})

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const scene = ctx.inputs.get('scene') as THREE.Scene | undefined
  const camera = ctx.inputs.get('camera') as THREE.Camera | undefined

  if (!scene || !camera) {
    if (xrViews.has(ctx.nodeId)) xrViews.delete(ctx.nodeId)
    const outputs = new Map<string, unknown>()
    outputs.set('texture', null)
    outputs.set('depth', null)
    outputs.set('xr', xrStatus(ctx.nodeId))
    return outputs
  }

  const held = xrViews.getOrCreate(ctx.nodeId, () => ({ texture: null, depth: null }))
  setXRView(ctx.nodeId, scene, camera)
  if (xrPresenting()) {
    // The session draws the scene from its own loop; the shared renderer belongs to it meanwhile.
    updateAvatars()
    return new Map<string, unknown>([
      ['texture', held.texture],
      ['depth', held.depth],
      ['xr', xrStatus(ctx.nodeId)],
    ])
  }

  const renderer = getThreeRenderer()
  const width = (ctx.controls.get('width') as number) ?? 512
  const height = (ctx.controls.get('height') as number) ?? 512
  const includeDepth = (ctx.controls.get('includeDepth') as boolean) ?? false
  const fx = readPostFx((id) => ctx.controls.get(id))
  const effects = hasEffects(fx)
  if (!effects && composers.has(ctx.nodeId)) composers.delete(ctx.nodeId)

  const outputs = new Map<string, unknown>()
  // Characters apply this frame's pose and face now, not after the draw (a frame late otherwise).
  updateAvatars()

  // Tone mapping only applies to a render to the canvas, and effects always end there; with either
  // on, Include Depth still renders its own target for the depth, and the texture is the canvas.
  if (includeDepth && (effects || fx.toneMapping !== 'none')) {
    const result = renderer.render(scene, camera, ctx.nodeId, width, height, true)
    outputs.set('depth', result.depthTexture ?? null)
  }

  if (includeDepth && !effects && fx.toneMapping === 'none') {
    // Render to render target with depth texture support
    const result = renderer.render(scene, camera, ctx.nodeId, width, height, true)
    outputs.set('texture', result.texture) // WebGLTexture
    outputs.set('depth', result.depthTexture ?? null) // WebGLTexture (depth values: 0=near, 1=far)
  } else {
    // Render to default framebuffer (canvas) for better compatibility
    if (effects) {
      const post = composers.getOrCreate(ctx.nodeId, () => new PostFx(renderer.getRenderer()))
      renderer.renderToCanvas(scene, camera, width, height, () => post.render(scene, camera, width, height, fx))
    } else {
      renderer.renderToCanvas(scene, camera, width, height, (r) => withToneMapping(r, fx, () => r.render(scene, camera)))
    }
    // The renderer's canvas is ONE shared element: with two Render 3D nodes, the second render
    // overwrote the first's output before its downstream consumers ran. Copy into a per-node
    // canvas (a GPU-side blit) so each node's output is stable for the rest of the frame.
    const src = renderer.getCanvas()
    const out = outputCanvases.getOrCreate(ctx.nodeId, () => document.createElement('canvas'))
    if (out.width !== src.width) out.width = src.width
    if (out.height !== src.height) out.height = src.height
    const c2d = out.getContext('2d')
    if (c2d) {
      c2d.clearRect(0, 0, out.width, out.height)
      c2d.drawImage(src, 0, 0)
      outputs.set('texture', out) // HTMLCanvasElement
    } else {
      outputs.set('texture', src)
    }
    if (!includeDepth) outputs.set('depth', null)
  }

  held.texture = outputs.get('texture') ?? null
  held.depth = outputs.get('depth') ?? null
  outputs.set('xr', xrStatus(ctx.nodeId))
  return outputs
}

export default defineNode({ ...declaration, executor })
