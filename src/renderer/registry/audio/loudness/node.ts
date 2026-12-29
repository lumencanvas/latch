import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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

export default defineNode({ definition })
