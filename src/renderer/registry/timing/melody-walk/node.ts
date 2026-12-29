import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Option values are the EXACT bellows `SCALES` keys (same curated 14-scale list as
// scale-quantize) — `new Scale(root, name)` throws on an unknown name, so getScale guards it.
const SCALE_NAMES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian',
  'harmonic minor', 'melodic minor', 'blues',
  'major pentatonic', 'minor pentatonic', 'whole tone', 'chromatic',
]

const definition: NodeDefinition = {
  id: 'melody-walk',
  name: 'Melody Walk',
  version: '1.0.0',
  category: 'timing',
  description: 'Clock-driven random walk over scale degrees — a tonal, stepwise melody generator (bellowsjs)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'clock', type: 'trigger', label: 'Clock' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'degree', type: 'number', label: 'Degree' },
  ],
  controls: [
    { id: 'root', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'scaleName', type: 'select', label: 'Scale', default: 'major', props: { options: SCALE_NAMES } },
    { id: 'octaveRange', type: 'number', label: 'Octave Range', default: 2, props: { min: 1, max: 3, step: 1 } },
    { id: 'leapChance', type: 'number', label: 'Leap Chance', default: 0.25, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'repeatPenalty', type: 'number', label: 'Repeat Penalty', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'gravity', type: 'number', label: 'Gravity', default: 0.3, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'velocity', type: 'number', label: 'Velocity', default: 100, props: { min: 0, max: 127, step: 1 } },
    { id: 'seed', type: 'number', label: 'Seed', default: 0, props: { min: 0, max: 9999, step: 1 } },
  ],
  info: {
    overview:
      'Generates a melody by taking one stepwise step per clock trigger — a random walk that stays in key and favours small moves, so the line sounds musical rather than jittery. Unlike a plain Random node, motion is tonal and gravitational: Gravity pulls the walk toward the chord tones (root/3rd/5th) so phrases keep resolving home, while Leap Chance lets it occasionally jump. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. The walk is deterministic per Seed, so a flow replays the same melody every time.',
    tips: [
      'Clock it from a metronome; each edge takes one step of the walk.',
      'Raise Gravity for melodies that keep resolving to chord tones; lower it for wandering lines.',
      'Leap Chance adds occasional jumps; Repeat Penalty discourages sitting on one note.',
      'Reset restarts the exact same walk (per Seed) — great for looped phrases.',
    ],
    pairsWith: ['metronome', 'step-sequencer', 'scale-quantize', 'bellows-instrument', 'synth'],
  },
  tags: ['melody', 'walk', 'random walk', 'generative', 'sequencer', 'note', 'stream', 'tonal', 'markov'],
}

export default defineNode({ definition })
