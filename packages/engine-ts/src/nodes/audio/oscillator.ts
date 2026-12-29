import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { getOrCreateNode } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/oscillator/node'

const MIN_OSCILLATOR_VOLUME = -96 // Essentially silent
const MAX_OSCILLATOR_VOLUME = 6 // Some headroom but prevents extreme amplification

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const frequency = (ctx.inputs.get('frequency') as number) ?? (ctx.controls.get('frequency') as number) ?? 440
  const detune = (ctx.inputs.get('detune') as number) ?? (ctx.controls.get('detune') as number) ?? 0
  const waveform = (ctx.controls.get('waveform') as OscillatorType) ?? 'sine'
  const rawVolume = (ctx.controls.get('volume') as number) ?? -6 // dB
  // Clamp volume to safe bounds
  const volume = Math.max(MIN_OSCILLATOR_VOLUME, Math.min(MAX_OSCILLATOR_VOLUME, rawVolume))

  // Get or create oscillator
  const osc = getOrCreateNode(ctx.nodeId, () => {
    const oscillator = new Tone.Oscillator({
      frequency,
      type: waveform,
      volume,
    })
    oscillator.start()
    return oscillator
  })

  // Update parameters
  setParam(osc.frequency, frequency)
  setParam(osc.detune, detune)
  if (osc.type !== waveform) {
    osc.type = waveform
  }
  setParam(osc.volume, volume)

  const outputs = new Map<string, unknown>()
  outputs.set('audio', osc)
  outputs.set('frequency', frequency)
  return outputs
}

export default defineNode({ ...declaration, executor })
