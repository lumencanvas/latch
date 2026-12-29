import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// buildProgression + diatonicTriads assume a 7-degree DIATONIC scale (one triad per degree),
// so only the seven-note modes are offered — a pentatonic/blues scale would misalign the
// degree→triad map. Names are the EXACT bellows `SCALES` keys (getScale still guards them).
const SCALE_NAMES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian',
  'harmonic minor', 'melodic minor',
]

const definition: NodeDefinition = {
  id: 'progression',
  name: 'Progression',
  version: '1.0.0',
  category: 'timing',
  description: 'Clock-driven, voice-led diatonic chord progression (bellowsjs)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'clock', type: 'trigger', label: 'Advance' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'notes', type: 'data', label: 'Voicing' },
    { id: 'root', type: 'number', label: 'Root' },
    { id: 'bass', type: 'number', label: 'Bass' },
    { id: 'roman', type: 'string', label: 'Roman' },
    { id: 'degree', type: 'number', label: 'Degree' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  controls: [
    { id: 'root', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'scaleName', type: 'select', label: 'Scale', default: 'major', props: { options: SCALE_NAMES } },
    { id: 'bars', type: 'number', label: 'Bars', default: 4, props: { min: 2, max: 16, step: 1 } },
    // 'toggle' (not 'boolean' — no control renderer exists for that type, so it never showed).
    { id: 'cadence', type: 'toggle', label: 'End on a Cadence', default: true },
    { id: 'octave', type: 'number', label: 'Octave', default: 4, props: { min: 2, max: 6, step: 1 } },
    { id: 'voiceLow', type: 'number', label: 'Voice Low', default: 48, props: { min: 36, max: 72, step: 1 } },
    { id: 'voiceHigh', type: 'number', label: 'Voice High', default: 84, props: { min: 60, max: 96, step: 1 } },
    { id: 'seed', type: 'number', label: 'Seed', default: 0, props: { min: 0, max: 9999, step: 1 } },
  ],
  info: {
    overview:
      'Generates a full harmonic progression and walks it one bar per clock trigger, emitting a smoothly voice-led chord each step. The bellowsjs planner builds a diatonic degree sequence (starting and, with Cadence on, ending on the tonic) for the chosen key; each bar is realized as a triad and voice-led from the previous chord so voices move by the smallest interval. Wire a metronome or bar clock into Advance, then Voicing into the Bellows Instrument (or fan Root/Bass into a synth). Everything is deterministic per Seed, so a flow replays note-for-note.',
    tips: [
      'Clock Advance from a bar-length metronome pulse; each edge moves to the next chord.',
      'Voicing is a polyphonic MIDI array — feed it straight into a poly synth or the Bellows Instrument; Bass gives you the lowest voice for a separate bassline.',
      'The first Advance after Play or Reset sounds the tonic (bar 0); each later edge moves one bar.',
      'Reset returns to the tonic (bar 0) without regenerating; change Seed to compose a new progression.',
      'With 2 bars and Cadence on, the plan is a half cadence (tonic → dominant-function chord).',
    ],
    pairsWith: ['metronome', 'step-sequencer', 'bellows-instrument', 'scale-quantize', 'arpeggiator'],
  },
  tags: ['progression', 'chords', 'harmony', 'voice-leading', 'generative', 'theory', 'roman'],
}

export default defineNode({ definition })
