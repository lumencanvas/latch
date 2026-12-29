import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/filter/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const frequency = (ctx.inputs.get('frequency') as number) ?? (ctx.controls.get('frequency') as number) ?? 1000
  const Q = Math.min(100, Math.max(0.0001, ctx.num('Q', 1) || 0.0001))
  const type = (ctx.controls.get('type') as BiquadFilterType) ?? 'lowpass'

  if (!audio) {
    const outputs = new Map<string, unknown>()
    outputs.set('audio', null)
    return outputs
  }

  // Get or create filter
  const filter = getOrCreateNode(ctx.nodeId, () => {
    return new Tone.Filter({
      frequency,
      type,
      Q,
    })
  }) as Tone.Filter

  // Update parameters
  setParam(filter.frequency, frequency)
  setParam(filter.Q, Q)
  if (filter.type !== type) {
    filter.type = type
  }

  // Connect input
  const prevInput = audioNodes.get(`${ctx.nodeId}_input`)
  if (prevInput !== audio) {
    if (prevInput) {
      prevInput.disconnect(filter)
    }
    audio.connect(filter)
    audioNodes.set(`${ctx.nodeId}_input`, audio)
  }

  const outputs = new Map<string, unknown>()
  outputs.set('audio', filter)
  return outputs
}

export default defineNode({ ...declaration, executor })
