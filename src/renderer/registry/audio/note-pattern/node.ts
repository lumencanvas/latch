import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'note-pattern',
  name: 'Note Pattern',
  version: '1.0.0',
  category: 'audio',
  description: 'Plays a melody or rhythm written as text, one step at a time (Tidal-style mini-notation).',
  icon: 'list-music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'step', type: 'trigger', label: 'Step', description: 'Advance one step (a Metronome\'s Beat, or a Clock)' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to the start of the pattern' },
    { id: 'pattern', type: 'string', label: 'Pattern', description: 'Replaces the Pattern text when wired' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'MIDI note of the step (the lowest, for a chord)' },
    { id: 'notes', type: 'array', label: 'Notes (chord)', description: 'Every note starting on this step' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Fires on steps that play a note' },
    { id: 'duration', type: 'number', label: 'Duration (steps)', description: 'How many steps the note lasts' },
    { id: 'position', type: 'number', label: 'Step in Cycle', description: '0-based step within the current cycle' },
    { id: 'cycle', type: 'number', label: 'Cycle' },
    { id: 'error', type: 'string', label: 'Error', description: 'What is wrong with the pattern text, with the column (empty when fine)' },
  ],
  controls: [
    { id: 'pattern', type: 'text', label: 'Pattern', default: 'c4 e4 g4 [c5 b4]', description: 'Notes (c4, eb3, f#5 or 60), ~ rest, [ ] group, [a,b] chord, a*2 repeat, a/2 stretch, <a b> alternate, a? sometimes', props: { placeholder: 'c4 e4 g4 [c5 b4]' } },
    { id: 'steps', type: 'number', label: 'Steps per Cycle', default: 0, description: '0 works it out from the pattern so every note lands on a step', props: { min: 0, max: 64, step: 1 } },
    { id: 'velocity', type: 'number', label: 'Velocity', default: 100, props: { min: 0, max: 127, step: 1 } },
    { id: 'chance', type: 'number', label: 'Chance for ?', default: 0.5, description: 'How often a note marked ? plays', props: { min: 0, max: 1, step: 0.01 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'text', bind: 'pattern', label: 'Pattern' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'steps', label: 'Steps per Cycle' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'velocity', label: 'Velocity' }, { type: 'number', bind: 'chance', label: 'Chance for ?' }] },
      { widgets: [{ type: 'readout', bind: 'error', source: 'output', label: 'Error' }] },
    ],
  },
  tags: ['pattern', 'mini-notation', 'tidal', 'strudel', 'melody', 'sequence', 'live coding', 'notes', 'rhythm', 'step'],
  info: {
    overview:
      'Write a melody as text and it plays one step each time Step fires. Items in a line share a cycle: "c4 e4 g4" is three steps, "[c4 e4] g4" squeezes two notes into the first half, "[c4,e4,g4]" is a chord, "~" a rest, "c4*2" repeats, "c4/2" stretches over two cycles, "<c4 e4>" takes turns each cycle, and "c4?" plays only sometimes. Steps per cycle works itself out so every note lands on a step; wire a Metronome\'s Beat into Step and Note + Trigger into a synth.',
    tips: [
      'A Metronome\'s Beat into Step, Notes and Trigger into Bellows SoundFont, Synth or SFZ Instrument.',
      'Set Steps per cycle to 16 to lock a pattern to sixteenth notes whatever it contains.',
      '<> is the easy way to vary a riff: "c4 e4 <g4 a4 b4>" changes its last note each time round.',
      'A mistake shows on the node with the column where it is.',
    ],
    pairsWith: ['metronome', 'bellows-soundfont', 'sfz-instrument', 'synth', 'scale-quantize'],
  },
}

export default defineNode({ definition })
