import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { parametricEqState } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/parametric-eq/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null

  // Get band parameters
  const freq1 = (ctx.controls.get('freq1') as number) ?? 200
  const gain1 = (ctx.controls.get('gain1') as number) ?? 0
  const q1 = (ctx.controls.get('q1') as number) ?? 1

  const freq2 = (ctx.controls.get('freq2') as number) ?? 1000
  const gain2 = (ctx.controls.get('gain2') as number) ?? 0
  const q2 = (ctx.controls.get('q2') as number) ?? 1

  const freq3 = (ctx.controls.get('freq3') as number) ?? 5000
  const gain3 = (ctx.controls.get('gain3') as number) ?? 0
  const q3 = (ctx.controls.get('q3') as number) ?? 1

  const outputs = new Map<string, unknown>()

  if (!audio) {
    outputs.set('audio', null)
    return outputs
  }

  // Initialize or get state
  let state = parametricEqState.get(ctx.nodeId)
  if (!state) {
    state = {
      band1: new Tone.Filter({ type: 'peaking', frequency: freq1, Q: q1, gain: gain1 }),
      band2: new Tone.Filter({ type: 'peaking', frequency: freq2, Q: q2, gain: gain2 }),
      band3: new Tone.Filter({ type: 'peaking', frequency: freq3, Q: q3, gain: gain3 }),
      prevInput: null,
    }
    // Chain filters together
    state.band1.connect(state.band2)
    state.band2.connect(state.band3)
    parametricEqState.set(ctx.nodeId, state)
  }

  // Update filter parameters
  setParam(state.band1.frequency, freq1)
  setParam(state.band1.Q, q1)
  setParam(state.band1.gain, gain1)

  setParam(state.band2.frequency, freq2)
  setParam(state.band2.Q, q2)
  setParam(state.band2.gain, gain2)

  setParam(state.band3.frequency, freq3)
  setParam(state.band3.Q, q3)
  setParam(state.band3.gain, gain3)

  // Connect input to first filter
  if (state.prevInput !== audio) {
    if (state.prevInput) {
      try {
        state.prevInput.disconnect(state.band1)
      } catch { /* ignore */ }
    }
    audio.connect(state.band1)
    state.prevInput = audio
  }

  outputs.set('audio', state.band3)
  return outputs
}

export default defineNode({ ...declaration, executor })
