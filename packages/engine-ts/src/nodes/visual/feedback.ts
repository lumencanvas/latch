import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { compileFxMaterial, resolveEffectSource } from '../../shared/visual/shared'
import declaration, { preset } from '@/registry/visual/feedback/node'

/**
 * The previous frame, per node. Two render targets alternate (`${id}_a` / `${id}_b`) so a frame
 * never samples the target it renders into; E0's prefix GC frees both when the node is deleted.
 * Stop clears the trail (the targets stay until delete, like every visual node's).
 */
export const feedbackState = defineNodeState<{ flip: boolean; prev: THREE.Texture | null; w: number; h: number }>({
  label: 'feedback',
})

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

export default defineNode({ ...declaration, executor })
