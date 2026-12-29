/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): notes swept
 * through every scale bellowsjs has (the options and the rest a saved flow could name), roots as
 * names, note names and numbers, the ones `Scale` rejects, and transposes past the MIDI range.
 */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const SCALES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian', 'harmonic minor', 'melodic minor', 'blues',
  'major pentatonic', 'minor pentatonic', 'whole tone', 'chromatic',
  // Not offered, but a bellows scale, so taken: eight notes, gaps of three, five notes.
  'altered', 'bebop major', 'octatonic half-whole', 'hirajoshi', 'enigmatic', 'ionian',
  // Object.prototype's names pass the app's guard (`SCALES[name]` is truthy) and fail in `Scale`.
  'constructor', 'toString', '__proto__',
]

// Names, note names (a digit makes it one), numbers (a pitch class, or a MIDI note from 12 up),
// and roots `Scale` throws on.
const ROOTS: unknown[] = ['C', 'F#', 'Bb', 'b', 'E#', 'Cb', 'C##', 'Dbb', 'C4', 'Db-1', 'g3', 'H', '', 'C#x', 3, 14, -5, 1.5, 11.75]

const sweep = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ note: from + i }))

export default defineVectors({
  prepare: __loadTheoryForTest,
  extra: [
    ...ROOTS.flatMap((root) => [59, 60, 61, 66, 70.5].map((note) => ({ inputs: { note }, controls: { root, scaleName: 'major', transpose: 0 } }))),
    ...[-24, 24, 7, 1.5, '3', 'x', null, true].flatMap((transpose) =>
      [0, 2, 125, 127, 64.5].map((note) => ({ inputs: { note }, controls: { root: 'D', scaleName: 'minor', transpose } })),
    ),
  ],
  sequences: [
    ...SCALES.map((scaleName) => steps({ root: 'C', scaleName, transpose: 0 }, sweep(47, 73))),
    ...['F#', 'Bb', 7].map((root) => steps({ root, scaleName: 'blues', transpose: -2 }, sweep(-3, 16))),
    steps({ root: 'A', scaleName: 'harmonic minor', transpose: 12 }, sweep(110, 130)),
    // Triggers pass through, the note held between them.
    steps({ root: 'E', scaleName: 'phrygian' }, [{ note: 64, trigger: 1 }, { note: 65, trigger: 1 }, { note: 66, trigger: 0 }, { note: 67, trigger: 1 }]),
  ],
})
