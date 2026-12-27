import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { compileFxMaterial, resolveEffectSource } from '../../shared/visual/shared'
import { scaledSize, type DelayResolution } from './frame-delay/logic'
import declaration, { preset } from '@/registry/visual/image-fx-pixel-sort/node'

/**
 * Two targets alternate (`${id}_a` / `${id}_b`): every sort step reads the previous one. In
 * Accumulate mode the last result is the next frame's start. Freed with the node (E0 prefix GC).
 */
export const pixelSortState = defineNodeState<{ prev: THREE.Texture | null; w: number; h: number; flip: boolean }>({
  label: 'pixel-sort',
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

  const res = ctx.str('resolution', 'half') as DelayResolution
  const { w, h } = scaledSize(source.w, source.h, res === 'full' || res === 'quarter' ? res : 'half')
  const steps = Math.max(1, Math.min(96, Math.round(ctx.num('steps', 24))))
  const state = pixelSortState.getOrCreate(ctx.nodeId, () => ({ prev: null, w: 0, h: 0, flip: false }))
  if (ctx.trig('reset') || state.w !== w || state.h !== h) state.prev = null
  state.w = w
  state.h = h

  renderer.setTime(ctx.totalTime)
  const values = fxUniformValues(preset.uniforms, (name) => ctx.inputs.get(name) ?? ctx.controls.get(name))
  let current: THREE.Texture | null = ctx.str('mode', 'live') === 'accumulate' && state.prev ? state.prev : source.tex
  try {
    for (let i = 0; i < steps; i++) {
      current = renderer.render(material, [
        ...values,
        { name: 'u_parity', type: 'float', value: i % 2 },
        { name: 'iChannel0', type: 'sampler2D', value: current },
      ], `${ctx.nodeId}_${state.flip ? 'b' : 'a'}`, w, h)
      state.flip = !state.flip
    }
    state.prev = current
    outputs.set('texture', current)
    outputs.set('_error', null)
  } catch (error) {
    outputs.set('texture', null)
    outputs.set('_error', error instanceof Error ? error.message : 'Render failed')
  }
  return outputs
}

export default defineNode({ ...declaration, executor })
