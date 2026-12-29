/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): every chord
 * type bellows knows, on sharp and flat roots and inverted, sets it can't name, junk among the
 * notes, and Roman numerals in each key and scale, including roots no scale degree is near.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const TYPES: number[][] = [
  [0, 4, 7], [0, 3, 7], [0, 4, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 6], [0, 4, 8], [0, 2, 7], [0, 5, 7],
  [0, 3, 6, 9], [0, 3, 6, 10], [0, 3, 7, 11], [0, 4, 7, 9], [0, 3, 7, 9], [0, 4, 7, 14], [0, 4, 7, 11, 14],
  [0, 3, 7, 10, 14], [0, 4, 7, 10, 14], [0, 4, 7, 10, 14, 17], [0, 4, 7, 10, 14, 21], [0, 4, 7, 10, 13],
  [0, 4, 7, 10, 15], [0, 4, 7, 10, 18], [0, 4, 8, 10], [0, 4, 8, 11],
]

const at = (notes: unknown, controls: Record<string, unknown> = {}) => ({ inputs: { notes }, controls: { key: 'C', scaleName: 'major', flats: false, ...controls } })

export default defineVectors({
  prepare: __loadTheoryForTest,
  extra: [
    // Every type on C, on a black key spelled both ways, and with its third in the bass.
    ...TYPES.flatMap((t) => [
      at(t.map((i) => 60 + i)),
      at(t.map((i) => 61 + i), { flats: true, key: 'Ab' }),
      at(t.map((i) => 66 + i), { key: 'F#', scaleName: 'dorian' }),
      at(t.map((i, k) => (k === 0 ? 72 : 60 + i)), { key: 'G', scaleName: 'mixolydian' }),
    ]),
    // Shared pitch sets (C6 and Am7), clusters, fifths, one pitch class, nothing.
    ...[[57, 60, 64, 67], [60, 64, 67, 69], [60, 61, 62], [60, 67], [60, 72, 84], [60], [], [60, 64, 67, 70, 73, 77, 81]].map((n) => at(n)),
    // Junk: numbers as strings, booleans, null (0), arrays of one, NaN and objects dropped.
    at(['60', 64, null, true, [67], NaN, { n: 1 }, 'x', undefined, Infinity, 64.4, 66.6]),
    ...['60 64 67', { 0: 60, 1: 64 }, 7, null].map((n) => at(n)),
    // Roman numerals: every mode, keys spelled every way, roots a semitone off (# or b by the line
    // of fifths), a root no degree is near (throws, kept empty), and keys bellows rejects.
    ...['minor', 'dorian', 'phrygian', 'lydian', 'locrian', 'harmonic minor', 'melodic minor', 'blues', 'hirajoshi', 'constructor', 'bogus'].flatMap((scaleName) =>
      [[61, 65, 68], [63, 67, 70], [65, 69, 72], [66, 70, 73], [70, 74, 77], [62, 65, 69]].map((n) => at(n, { key: 'D', scaleName })),
    ),
    ...['Bb', 'b', 'C#', 'E#', 'H', '', 'C4', 'Db-1'].map((key) => at([62, 66, 69], { key })),
    at([65, 69, 72], { key: 'C', scaleName: 'hirajoshi' }),
    at([61, 65, 68, 71], { key: 'C', scaleName: 'major', flats: 'true' }),
  ],
})
