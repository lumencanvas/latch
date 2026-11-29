import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { compileFxMaterial, resolveEffectSource } from '../shared'

const preset = getPresetById('feedback')!

/**
 * The previous frame, per node. Two render targets alternate (`${id}_a` / `${id}_b`) so a frame
 * never samples the target it renders into; E0's prefix GC frees both when the node is deleted.
 * Stop clears the trail (the targets stay until delete, like every visual node's).
 */
export const feedbackState = defineNodeState<{ flip: boolean; prev: THREE.Texture | null; w: number; h: number }>({
  label: 'feedback',
})

const definition: NodeDefinition = {
  id: 'feedback',
  name: 'Feedback FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Trails and echoes: the last frame, zoomed, turned and faded, under the source.',
  icon: 'refresh-ccw-dot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Clear the trail' },
    ...generateModulationInputs(preset.uniforms),
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['feedback', 'trails', 'echo', 'video feedback', 'feedback top', 'cache', 'jit.fx', 'gemframebuffer', 'tunnel', 'vj', 'fx'],
  info: {
    overview:
      'Feeds the output back into itself: each frame, the last frame is zoomed, rotated, shifted, hue-shifted and faded by Amount, then mixed under the source. Moving sources leave trails; a little zoom makes tunnels.',
    tips: [
      'Amount near 1 gives long trails; around 0.8 they fade fast. Above 1.0 zoom pulls the trail outward, below pulls it in.',
      'Small Rotate plus Zoom makes a spiral tunnel; Hue Shift cycles the colours as the trail ages.',
      'Wire an LFO or audio level into Zoom or Rotate, and a trigger into Reset to clear it on a beat.',
    ],
    pairsWith: ['webcam', 'shader', 'blur', 'image-fx-kaleidoscope', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    outputs.set('texture', null)
    outputs.set('_error', ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : null)
    return outputs
  }

  const material = compileFxMaterial(ctx.nodeId, preset.fragmentCode, preset.uniforms)
  if ('error' in material) {
    outputs.set('texture', null)
    outputs.set('_error', material.error)
    return outputs
  }

  const state = feedbackState.getOrCreate(ctx.nodeId, () => ({ flip: false, prev: null, w: 0, h: 0 }))
  // A resize reallocates the targets, so the old previous frame is gone.
  if (ctx.trig('reset') || state.w !== source.w || state.h !== source.h) state.prev = null
  state.w = source.w
  state.h = source.h

  renderer.setTime(ctx.totalTime)
  const uniforms = [
    ...fxUniformValues(preset.uniforms, (name) => ctx.inputs.get(name) ?? ctx.controls.get(name)),
    { name: 'iChannel0', type: 'sampler2D' as const, value: source.tex },
    { name: 'iChannel1', type: 'sampler2D' as const, value: state.prev },
  ]
  try {
    const texture = renderer.render(material, uniforms, `${ctx.nodeId}_${state.flip ? 'b' : 'a'}`, source.w, source.h)
    state.prev = texture
    state.flip = !state.flip
    outputs.set('texture', texture)
    outputs.set('_error', null)
  } catch (error) {
    outputs.set('texture', null)
    outputs.set('_error', error instanceof Error ? error.message : 'Render failed')
  }
  return outputs
}

export default defineNode({ definition, executor })
