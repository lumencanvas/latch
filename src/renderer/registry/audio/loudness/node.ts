import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { Loudness } from '@/services/audio/analysis'

/** Per node: its tap and loudness meter, freed on Stop and delete. */
export const loudnessState = defineNodeState<TapSlot<Loudness>>({ label: 'loudness', dispose: disposeTapSlot })

const definition: NodeDefinition = {
  id: 'loudness',
  name: 'Loudness (LUFS)',
  version: '1.0.0',
  category: 'audio',
  description: 'Measures loudness the way broadcast and streaming do (LUFS), not just signal level.',
  icon: 'gauge',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Start the Integrated measurement over' },
  ],
  outputs: [
    { id: 'momentary', type: 'number', label: 'Momentary', description: 'LUFS over the last 0.4 s (−70 is silence)' },
    { id: 'shortTerm', type: 'number', label: 'Short-term', description: 'LUFS over the last 3 s' },
    { id: 'integrated', type: 'number', label: 'Integrated', description: 'Gated LUFS since start or Reset: the number streaming targets (around −14) refer to' },
    { id: 'truePeak', type: 'number', label: 'True Peak (dB)', description: 'Highest inter-sample peak, dBTP' },
  ],
  controls: [],
  tags: ['loudness', 'lufs', 'lkfs', 'ebu r128', 'bs.1770', 'meter', 'true peak', 'mastering', 'broadcast'],
  info: {
    overview:
      'A loudness meter to the EBU R128 / ITU BS.1770 standard. Momentary and Short-term follow how loud it sounds now; Integrated is the whole performance\'s loudness since you started or fired Reset, the figure streaming services normalise to (around −14 LUFS). True peak catches clipping between samples. Unlike Audio Analyzer\'s level, LUFS weighs frequencies the way ears do.',
    tips: [
      'Put it on the master (an Audio Output\'s source) to check a set\'s level.',
      'Short-term through a Map Range makes a calmer level meter than raw level.',
      'Fire Reset at the start of a take so Integrated covers just that take.',
    ],
    pairsWith: ['audio-analyzer', 'mixer', 'record-audio', 'map-range'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const slot = loudnessState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('@/services/audio/analysis')).Loudness(rate))
  if (ready) {
    ready.tap.setSource((ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null)
    if (ctx.trig('reset')) ready.analyzer.reset()
    ready.tap.drain((l, r) => ready.analyzer.push(l, r))
  }
  const v = ready?.analyzer.values()
  return new Map<string, unknown>([
    ['momentary', v?.momentary ?? -70],
    ['shortTerm', v?.shortTerm ?? -70],
    ['integrated', v?.integrated ?? -70],
    ['truePeak', v?.truePeak ?? -Infinity],
    ['_error', slot.error],
  ])
}

export default defineNode({ definition, executor })
