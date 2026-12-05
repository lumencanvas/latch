import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { fxUniformValues } from '@/services/visual/fxUniforms'
import { compileFxMaterial, resolveEffectSource } from '../shared'
import { scaledSize, type DelayResolution } from '../frame-delay/logic'

const preset = getPresetById('pixel-sort')!

/**
 * Two targets alternate (`${id}_a` / `${id}_b`): every sort step reads the previous one. In
 * Accumulate mode the last result is the next frame's start. Freed with the node (E0 prefix GC).
 */
export const pixelSortState = defineNodeState<{ prev: THREE.Texture | null; w: number; h: number; flip: boolean }>({
  label: 'pixel-sort',
})

const definition: NodeDefinition = {
  id: 'image-fx-pixel-sort',
  name: 'Pixel Sort FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Sorts runs of pixels by brightness into glitchy streaks.',
  icon: 'arrow-down-wide-narrow',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Start sorting again from the source (Accumulate mode)' },
    ...generateModulationInputs(preset.uniforms),
    { id: 'steps', type: 'number', label: 'Steps per Frame' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms),
    { id: 'steps', type: 'number', label: 'Steps per Frame', default: 24, description: 'Sort steps each frame: longer streaks cost more', props: { min: 1, max: 96, step: 1 } },
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'live',
      description: 'Live sorts each new frame; Accumulate keeps sorting the last result until Reset',
      props: { options: [{ value: 'live', label: 'Live' }, { value: 'accumulate', label: 'Accumulate' }] },
    },
    {
      id: 'resolution', type: 'select', label: 'Resolution', default: 'half',
      description: 'Lower resolution sorts longer streaks for the same cost',
      props: { options: [{ value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }, { value: 'quarter', label: 'Quarter' }] },
    },
  ],
  tags: ['fx', 'pixel sort', 'pixelsort', 'glitch', 'sort', 'databending', 'streaks', 'jit.fx', 'vj'],
  info: {
    overview:
      'Sorts pixels along rows (or columns) by brightness, but only those whose brightness is inside the Range, so mid-tones melt into streaks while shadows and highlights hold. Live re-sorts every frame for short streaks on video; Accumulate keeps sorting the same image, so streaks grow until you Reset.',
    tips: [
      'Narrow the Range to sort only part of the image; widen it to melt everything.',
      'Accumulate on a still image or a paused video makes the classic long pixel-sort streaks.',
      'Each step is a full pass on the GPU: raise Steps for longer streaks, or lower Resolution to keep it fast.',
    ],
    pairsWith: ['webcam', 'image-fx-glitch', 'image-fx-rgb-shift', 'main-output'],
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

export default defineNode({ definition, executor })
