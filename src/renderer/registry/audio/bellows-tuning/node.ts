import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

export const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const definition: NodeDefinition = {
  id: 'bellows-tuning',
  name: 'Bellows Tuning',
  version: '1.0.0',
  category: 'audio',
  description: 'Retunes every bellows instrument: any equal division of the octave (19-EDO, 24-EDO quarter tones…), just intonation, or a Scala .scl tuning',
  icon: 'sliders',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'note', type: 'number', label: 'Note' }],
  outputs: [
    { id: 'hz', type: 'number', label: 'Note → Hz' },
    { id: 'cents', type: 'number', label: 'Cents from 12-TET' },
    { id: 'name', type: 'string', label: 'Tuning' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Tuning', default: 'edo',
      props: { options: [
        { value: '12', label: 'Standard (12-TET)' },
        { value: 'edo', label: 'Equal Division (N-EDO)' },
        { value: 'ji', label: 'Just Intonation (5-limit, 12 notes)' },
        { value: 'scala', label: 'Scala file (.scl text)' },
      ] },
    },
    { id: 'edo', type: 'number', label: 'Notes per Octave', default: 19, when: { mode: 'edo' }, props: { min: 5, max: 72, step: 1 } },
    { id: 'root', type: 'select', label: 'Root (1/1)', default: 'C', when: { mode: { ne: 'edo' } }, props: { options: ROOTS } },
    {
      id: 'scl', type: 'text', label: 'Scala .scl', default: '', when: { mode: 'scala' },
      description: 'Paste the contents of a .scl file (thousands are free in the Scala archive).',
      props: { placeholder: '! my.scl\nDescription\n 5\n!\n 9/8\n 5/4\n 3/2\n 5/3\n 2/1' },
    },
    { id: 'reference', type: 'number', label: 'A4 Reference (Hz)', default: 440, props: { min: 380, max: 480, step: 0.1 } },
  ],
  info: {
    overview:
      'Changes the tuning system of every bellows sound in the flow (Bellows Instrument, Chord, SoundFont, Granular, Singer, Voice Keys). Equal Division splits the octave into any number of equal steps: 19-EDO for sweeter thirds, 24 for quarter tones, 31 for meantone-like harmony. Just Intonation tunes the twelve keys to pure whole-number ratios from the root. Scala loads any of the thousands of historical and experimental tunings in the .scl format. In EDO tunings each MIDI note number is one step, so a keyboard plays the new scale step by step.',
    tips: [
      'Use one Tuning node per flow; deleting it returns bellows to standard tuning.',
      'Note → Hz converts a note through the current tuning, so you can feed a Tone.js Oscillator the same pitches.',
      'In 19-EDO the octave is 19 keys wide on the keyboard: play upward from MIDI 60 to hear the scale.',
    ],
    pairsWith: ['bellows-instrument', 'bellows-soundfont', 'keyboard', 'midi-input', 'oscillator'],
  },
  tags: ['tuning', 'microtonal', 'edo', 'just intonation', 'scala', 'xenharmonic', 'temperament', 'bellows'],
}

export default defineNode({ definition })
