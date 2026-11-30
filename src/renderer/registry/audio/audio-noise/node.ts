import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { levelToDb } from '../mixer/logic'
import { setParam } from '../shared'

/** Per node; stopped and freed on Stop and delete. */
export const noiseState = defineNodeState<Tone.Noise>({
  label: 'audio-noise',
  dispose: (n) => {
    n.stop()
    n.dispose()
  },
})

const definition: NodeDefinition = {
  id: 'audio-noise',
  name: 'Noise (audio)',
  version: '1.0.0',
  category: 'audio',
  description: 'White, pink or brown noise: a sound source for wind, surf, hi-hats and risers.',
  icon: 'audio-waveform',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'level', type: 'number', label: 'Level' },
    { id: 'gate', type: 'boolean', label: 'On', description: 'Overrides the On control' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    {
      id: 'color', type: 'select', label: 'Colour', default: 'white',
      description: 'White is bright and hissy; pink is even across octaves; brown is deep, like surf.',
      props: { options: [{ value: 'white', label: 'White' }, { value: 'pink', label: 'Pink' }, { value: 'brown', label: 'Brown' }] },
    },
    { id: 'level', type: 'slider', label: 'Level', default: 0.3, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'gate', type: 'toggle', label: 'On', default: true },
  ],
  tags: ['noise', 'white noise', 'pink noise', 'brown noise', 'hiss', 'wind', 'noise~', 'pink~', 'noise chop'],
  info: {
    overview:
      'Plays continuous noise. White noise is bright, pink noise sounds even from low to high, and brown noise is deep and soft, like surf. Shape it with a Filter and an Envelope to make wind, waves, hi-hats or risers.',
    tips: [
      'Noise through a Filter with an LFO on the cutoff sounds like wind.',
      'A short Envelope on Level turns white noise into a hi-hat or snare.',
    ],
    pairsWith: ['filter', 'envelope', 'mixer', 'reverb'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const color = ctx.str('color', 'white') as 'white' | 'pink' | 'brown'
  const n = noiseState.getOrCreate(ctx.nodeId, () => new Tone.Noise(color).start())
  if (n.type !== color && ['white', 'pink', 'brown'].includes(color)) n.type = color
  const db = ctx.bool('gate', true) ? levelToDb(Math.max(0, ctx.num('level', 0.3))) : -Infinity
  setParam(n.volume, db) // only when it changes (a dB read-back rarely matches exactly)
  return new Map<string, unknown>([['audio', n]])
}

export default defineNode({ definition, executor })
