import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ArpMode } from 'bellowsjs'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const SCALE_NAMES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian',
  'harmonic minor', 'melodic minor', 'blues',
  'major pentatonic', 'minor pentatonic', 'whole tone', 'chromatic',
]
const MODES: ArpMode[] = ['up', 'down', 'updown', 'downup', 'random', 'order']

const definition: NodeDefinition = {
  id: 'arpeggiator',
  name: 'Arpeggiator',
  version: '1.0.0',
  category: 'timing',
  description: 'Clock-driven arpeggiator — emits a note stream over a chord/scale (bellowsjs)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'clock', type: 'trigger', label: 'Clock' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
    { id: 'notes', type: 'data', label: 'Notes' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'notes', type: 'data', label: 'Pool' },
  ],
  controls: [
    { id: 'mode', type: 'select', label: 'Mode', default: 'up', props: { options: MODES } },
    { id: 'octaves', type: 'number', label: 'Octaves', default: 1, props: { min: 1, max: 4, step: 1 } },
    { id: 'velocity', type: 'number', label: 'Velocity', default: 100, props: { min: 0, max: 127, step: 1 } },
    { id: 'root', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'scaleName', type: 'select', label: 'Scale', default: 'major', props: { options: SCALE_NAMES } },
    { id: 'seed', type: 'number', label: 'Seed', default: 0, props: { min: 0, max: 9999, step: 1 } },
  ],
  info: {
    overview:
      'Advances through a note pool on every clock trigger and emits one note at a time — the classic arpeggiator note stream. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. Feed a chord array into Notes to arpeggiate it; leave it unconnected to arpeggiate the root triad of the chosen key. Random mode is deterministic per Seed, so a flow replays identically.',
    tips: [
      'Clock it from a metronome beat; up/down/updown/random set the pattern shape.',
      'Wire a Chord node into Notes to arpeggiate real harmony; otherwise it uses the root triad.',
      'Reset returns to the start of the cycle (and re-seeds random mode) for tight loops.',
    ],
    pairsWith: ['metronome', 'step-sequencer', 'chord', 'bellows-instrument', 'synth'],
  },
  tags: ['arpeggiator', 'arp', 'sequencer', 'generative', 'note', 'stream', 'melody'],
}

export default defineNode({ definition })
