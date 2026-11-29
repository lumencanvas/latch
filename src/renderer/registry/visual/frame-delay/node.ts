import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type * as THREE from 'three'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer, peekThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { getPresetById } from '@/services/visual/ShaderPresets'
import { compileFxMaterial, resolveEffectSource } from '../shared'
import { maxDelayFrames, ringStep, scaledSize, type DelayResolution } from './logic'

const copy = getPresetById('passthrough')!

interface DelayState {
  /** Frames written since the ring was last reset. */
  written: number
  /** Ring slot textures (`${id}_r<slot>` render targets). */
  slots: (THREE.Texture | null)[]
  w: number
  h: number
}

/** Free ring slots from `from` up (their `${id}_r<k>` targets) when the ring shrinks. */
function freeSlots(nodeId: string, from: number, to: number): void {
  const renderer = peekThreeShaderRenderer()
  for (let k = from; k < to; k++) renderer?.deleteRenderTarget(`${nodeId}_r${k}`)
}

/**
 * The ring, per node. Its slots are render targets named after the node, so E0's prefix GC frees
 * them all on delete (like every visual node's, they outlive Stop); a shorter delay frees the
 * slots it no longer needs straight away.
 */
export const frameDelayState = defineNodeState<DelayState>({ label: 'frame-delay' })

const definition: NodeDefinition = {
  id: 'frame-delay',
  name: 'Frame Delay',
  version: '1.0.0',
  category: 'visual',
  description: 'Shows the source as it was a number of frames ago.',
  icon: 'history',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'frames', type: 'number', label: 'Delay (frames)' },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'delay', type: 'number', label: 'Delay', description: 'The delay actually used, in frames (capped by memory)' },
  ],
  controls: [
    { id: 'frames', type: 'number', label: 'Delay (frames)', default: 30, description: 'How far back to show; at 60 fps, 60 frames is one second', props: { min: 1, max: 600, step: 1 } },
    {
      id: 'resolution', type: 'select', label: 'Resolution', default: 'half',
      description: 'Lower resolution holds more frames in the same memory',
      props: { options: [{ value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }, { value: 'quarter', label: 'Quarter' }] },
    },
  ],
  tags: ['delay', 'frame delay', 'time machine', 'cache', 'jit.fx.tp.delay', 'echo', 'video delay', 'buffer', 'vj'],
  info: {
    overview:
      'Keeps the last frames of its source and shows the one from the chosen number of frames ago. Mix it with the live source in Blend for echoes, or difference them to see motion.',
    tips: [
      'Delay is capped by GPU memory (256 MB): the Delay output shows the delay actually used. Half or Quarter resolution holds four or sixteen times more frames.',
      'Blend the delayed and live feeds in Difference mode to light up only what moved.',
    ],
    pairsWith: ['webcam', 'blend', 'feedback', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    outputs.set('texture', null)
    outputs.set('delay', 0)
    outputs.set('_error', ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : null)
    return outputs
  }

  const material = compileFxMaterial(`${ctx.nodeId}_copy`, copy.fragmentCode, copy.uniforms)
  if ('error' in material) {
    outputs.set('texture', null)
    outputs.set('_error', material.error)
    return outputs
  }

  const res = (ctx.str('resolution', 'half') as DelayResolution)
  const { w, h } = scaledSize(source.w, source.h, res === 'full' || res === 'quarter' ? res : 'half')
  const frames = Math.max(1, Math.min(Math.round(ctx.num('frames', 30)), maxDelayFrames(w, h)))

  const state = frameDelayState.getOrCreate(ctx.nodeId, () => ({ written: 0, slots: [], w: 0, h: 0 }))
  const { slots } = ringStep(0, frames)
  // A new size or delay length starts the ring over; slots it no longer needs are freed now.
  if (state.w !== w || state.h !== h || state.slots.length !== slots) {
    if (state.slots.length > slots) freeSlots(ctx.nodeId, slots, state.slots.length)
    state.slots = Array.from({ length: slots }, () => null)
    state.written = 0
    state.w = w
    state.h = h
  }

  const step = ringStep(state.written, frames)
  try {
    state.slots[step.write] = renderer.render(
      material,
      [{ name: 'iChannel0', type: 'sampler2D', value: source.tex }],
      `${ctx.nodeId}_r${step.write}`,
      w,
      h,
    )
    state.written++
    outputs.set('texture', state.slots[step.read] ?? state.slots[step.write])
    outputs.set('delay', step.delay)
    outputs.set('_error', null)
  } catch (error) {
    outputs.set('texture', null)
    outputs.set('_error', error instanceof Error ? error.message : 'Render failed')
  }
  return outputs
}

export default defineNode({ definition, executor })
