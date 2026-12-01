import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioNodes, getOrCreateNode, setParam } from '../shared'

const definition: NodeDefinition = {
  id: 'filter',
  name: 'Filter',
  version: '1.0.0',
  category: 'audio',
  description: 'Filter audio frequencies',
  icon: 'sliders',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'frequency', type: 'number', label: 'Freq' },
    { id: 'Q', type: 'number', label: 'Q', description: 'Overrides the Q control (resonance), 0.0001–100' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    { id: 'frequency', type: 'number', label: 'Frequency', default: 1000 },
    { id: 'Q', type: 'number', label: 'Q', default: 1, description: 'Resonance: how sharp the filter is around its frequency', props: { min: 0.0001, max: 100, step: 0.1 } },
    { id: 'type', type: 'select', label: 'Type', default: 'lowpass', props: { options: ['lowpass', 'highpass', 'bandpass', 'notch'] } },
  ],
  tags: ['filter', 'lowpass', 'highpass', 'bandpass', 'cutoff', 'resonance', 'eq', 'effect'],
  info: {
    overview: 'A standard biquad filter that removes or emphasizes frequencies in the audio signal. Supports lowpass, highpass, bandpass, and notch modes. The Q parameter controls the sharpness of the filter curve around the cutoff frequency.',
    tips: [
      'Automate the frequency input with an envelope or LFO for classic filter sweep effects.',
      'Use bandpass mode with a high Q to isolate a narrow frequency band.',
      'Chain two filters in series for a steeper rolloff (24 dB/octave instead of 12).',
    ],
    pairsWith: ['oscillator', 'gain', 'envelope', 'audio-output', 'svf-filter'],
  },
}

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

export default defineNode({ definition, executor })
