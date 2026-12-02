import { defineNode } from '@/engine/defineNode'
import { updateAvatars } from '@/services/visual/avatars'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { PostFx, readPostFx, hasEffects, withToneMapping } from '@/services/visual/postfx'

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

const FX = { effects: true }

const definition: NodeDefinition = {
  id: 'render-3d',
  name: 'Render 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Render 3D scene to texture',
  icon: 'image',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene', required: true },
    { id: 'camera', type: 'camera3d', label: 'Camera', required: true },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'depth', type: 'texture', label: 'Depth' },
  ],
  controls: [
    { id: 'width', type: 'number', label: 'Width', default: 512, props: { min: 64, max: 2048 } },
    { id: 'height', type: 'number', label: 'Height', default: 512, props: { min: 64, max: 2048 } },
    { id: 'includeDepth', type: 'toggle', label: 'Include Depth', default: false },
    {
      id: 'toneMapping', type: 'select', label: 'Tone Mapping', default: 'none',
      props: { options: [
        { value: 'none', label: 'None' }, { value: 'aces', label: 'ACES Filmic' },
        { value: 'agx', label: 'AgX' }, { value: 'neutral', label: 'Neutral' },
      ] },
    },
    { id: 'exposure', type: 'slider', label: 'Exposure', default: 1, props: { min: 0, max: 4, step: 0.01 }, when: { toneMapping: { ne: 'none' } } },
    { id: 'effects', type: 'toggle', label: 'Effects', default: false },
    { id: 'bloom', type: 'toggle', label: 'Bloom', default: false, when: FX },
    { id: 'bloomStrength', type: 'slider', label: 'Bloom Strength', default: 0.8, props: { min: 0, max: 3, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'bloomRadius', type: 'slider', label: 'Bloom Radius', default: 0.4, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'bloomThreshold', type: 'slider', label: 'Bloom Threshold', default: 0.8, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'dof', type: 'toggle', label: 'Depth of Field', default: false, when: FX },
    { id: 'focus', type: 'number', label: 'Focus Distance', default: 5, props: { min: 0.01, max: 1000, step: 0.1 }, when: { ...FX, dof: true } },
    { id: 'aperture', type: 'slider', label: 'Aperture', default: 0.5, props: { min: 0, max: 10, step: 0.01 }, when: { ...FX, dof: true } },
    { id: 'maxBlur', type: 'slider', label: 'Max Blur', default: 0.01, props: { min: 0, max: 0.05, step: 0.001 }, when: { ...FX, dof: true } },
    { id: 'ao', type: 'toggle', label: 'Ambient Occlusion', default: false, when: FX },
    { id: 'aoRadius', type: 'slider', label: 'AO Radius', default: 0.5, props: { min: 0.01, max: 4, step: 0.01 }, when: { ...FX, ao: true } },
    { id: 'aoIntensity', type: 'slider', label: 'AO Intensity', default: 1, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, ao: true } },
    { id: 'vignette', type: 'toggle', label: 'Vignette', default: false, when: FX },
    { id: 'vignetteAmount', type: 'slider', label: 'Vignette Amount', default: 1, props: { min: 0, max: 2, step: 0.01 }, when: { ...FX, vignette: true } },
  ],
  tags: ['render', '3d', 'output', 'rasterize', 'draw', 'camera', 'scene'],
  info: {
    overview: 'Takes a scene and a camera and produces a rendered texture output. This is the final step in any 3D pipeline. It can also output a depth buffer for post-processing effects.',
    tips: [
      'Increase width and height for sharper output, but watch performance on complex scenes.',
      'Enable Include Depth to get a depth texture for fog, DOF, or edge-detection effects.',
      'Connect the texture output to an image display or further processing nodes.',
      'Tone Mapping (ACES, AgX, Neutral) squeezes bright lights into range; Exposure brightens or darkens before it.',
      'Turn on Effects for Bloom, Depth of Field, Ambient Occlusion and Vignette. They run on the GPU next to the scene, so they can read its depth; each costs frame time, so turn on only what you use.',
    ],
    pairsWith: ['scene-3d', 'camera-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const scene = ctx.inputs.get('scene') as THREE.Scene | undefined
  const camera = ctx.inputs.get('camera') as THREE.Camera | undefined

  if (!scene || !camera) {
    const outputs = new Map<string, unknown>()
    outputs.set('texture', null)
    outputs.set('depth', null)
    return outputs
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

  return outputs
}

export default defineNode({ definition, executor })
