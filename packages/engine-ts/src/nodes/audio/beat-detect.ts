import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { findBeat } from '../../shared/audio/beats'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import declaration from '@/registry/audio/beat-detect/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  // null is as absent as undefined.
  const control = (id: string) => (ctx.controls.get(id) as number | null) ?? undefined

  if (!audio) {
    const outputs = new Map<string, unknown>()
    outputs.set('beat', false)
    outputs.set('bpm', 0)
    outputs.set('energy', 0)
    return outputs
  }

  // Get or create FFT analyzer for this node
  const fft = getOrCreateNode(`${ctx.nodeId}_fft`, () => {
    const f = new Tone.FFT(256)
    return f
  }) as Tone.FFT

  // Connect input
  const prevInput = audioNodes.get(`${ctx.nodeId}_input`)
  if (prevInput !== audio) {
    if (prevInput) {
      prevInput.disconnect(fft)
    }
    audio.connect(fft)
    audioNodes.set(`${ctx.nodeId}_input`, audio)
  }

  const { beat, bpm, energy } = findBeat(ctx.nodeId, fft.getValue(), {
    sensitivity: control('sensitivity'),
    minInterval: control('minInterval'),
    decayRate: control('decayRate'),
  })
  return new Map<string, unknown>([['beat', beat], ['bpm', bpm], ['energy', energy]])
}

export default defineNode({ ...declaration, executor })
