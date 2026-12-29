import { defineNode } from '@/engine/defineNode'
import type { ControlDefinition, NodeDefinition, UIWidget } from '@/stores/nodes'

export const CHANNELS = ['a', 'b', 'c', 'd'] as const

const channelControls = (ch: string, n: number): ControlDefinition[] => [
  { id: `level_${ch}`, type: 'slider', label: `Level ${n}`, default: 0.8, props: { min: 0, max: 1.5, step: 0.01 } },
  { id: `pan_${ch}`, type: 'slider', label: `Pan ${n}`, default: 0, description: '−1 left, 0 centre, 1 right', props: { min: -1, max: 1, step: 0.01 } },
  { id: `mute_${ch}`, type: 'toggle', label: `Mute ${n}`, default: false },
  { id: `solo_${ch}`, type: 'toggle', label: `Solo ${n}`, default: false },
]

const stripRow = (ch: string, n: number): { label: string; inline: boolean; widgets: UIWidget[] } => ({
  label: `${n}`,
  inline: true,
  widgets: [
    { type: 'knob', bind: `level_${ch}`, label: 'Level', props: { min: 0, max: 1.5, step: 0.01 } },
    { type: 'knob', bind: `pan_${ch}`, label: 'Pan', props: { min: -1, max: 1, step: 0.01 } },
    { type: 'toggle', bind: `mute_${ch}`, label: 'M' },
    { type: 'toggle', bind: `solo_${ch}`, label: 'S' },
  ],
})

const definition: NodeDefinition = {
  id: 'mixer',
  name: 'Mixer',
  version: '1.0.0',
  category: 'audio',
  description: 'Mixes up to four sounds, each with its own level, pan, mute and solo.',
  icon: 'sliders-vertical',
  platforms: ['web', 'electron'],
  inputs: CHANNELS.map((ch, i) => ({ id: ch, type: 'audio' as const, label: `In ${i + 1}` })),
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'levels', type: 'array', label: 'Levels', description: 'Each channel\'s level after its fader, 0–1' },
  ],
  controls: [
    ...CHANNELS.flatMap((ch, i) => channelControls(ch, i + 1)),
    { id: 'master', type: 'slider', label: 'Master', default: 1, props: { min: 0, max: 1.5, step: 0.01 } },
  ],
  ui: {
    rows: [
      ...CHANNELS.map((ch, i) => stripRow(ch, i + 1)),
      { widgets: [{ type: 'slider', bind: 'master', label: 'Master' }] },
    ],
  },
  tags: ['mixer', 'mix', 'channel', 'pan', 'mute', 'solo', 'bus', 'sum', 'matrix~', 'mixer chop', 'console'],
  info: {
    overview:
      'Combines up to four sounds into one. Each channel has a level (1 = unchanged), a pan from left to right, mute, and solo: soloing a channel silences the ones that aren\'t soloed, in this mixer only. Levels outputs each channel\'s level after its fader, for meters or visuals.',
    tips: [
      'Mix drums, bass and a pad here, then send the result to Audio Output or a Reverb.',
      'Expose the levels to the Control Panel for a live mixing desk.',
      'Levels into a visual makes each instrument drive its own shape.',
    ],
    pairsWith: ['audio-output', 'reverb', 'bellows-instrument', 'audio-analyzer'],
  },
}

export default defineNode({ definition })
