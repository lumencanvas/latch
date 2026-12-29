/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): progressions
 * walked bar by bar on the clock, over seeds, lengths, cadences, scales of five to twelve notes and
 * voice ranges from wide to too narrow, with resets and settings changed mid-phrase.
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const base = { root: 'C', scaleName: 'major', bars: 4, cadence: true, octave: 4, voiceLow: 48, voiceHigh: 84, seed: 0 }

/** `n` frames, the clock rising every other one. */
const walk = (n: number, controls: Record<string, unknown>, at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown> } = () => ({})) =>
  timed(n, 0.1, controls, (f) => {
    const s = at(f)
    return { inputs: { clock: f % 2, ...s.inputs }, controls: s.controls }
  })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    walk(20, base),
    ...[1, 2, 42, 9999, 3.7].map((seed) => walk(20, { ...base, seed })),
    ...[2, 3, 5, 8, 16, 1, 20].map((bars) => walk(36, { ...base, bars, seed: bars })),
    ...[false, 0, 'false'].map((cadence) => walk(20, { ...base, cadence, seed: 5 })),
    ...['minor', 'harmonic minor', 'melodic minor', 'major pentatonic', 'blues', 'whole tone', 'chromatic', 'bebop major', 'locrian'].map((scaleName) =>
      walk(20, { ...base, scaleName, seed: 3, bars: 8 }),
    ),
    ...['F#', 'Bb', 'b'].map((root) => walk(12, { ...base, root, seed: 11 })),
    // Voice ranges: narrow, wide, given upside down, one note (nothing fits), and the octave.
    ...[[60, 66], [36, 96], [72, 60], [70, 70], [64, 76]].map(([voiceLow, voiceHigh]) => walk(16, { ...base, voiceLow, voiceHigh, seed: 8 })),
    ...[2, 6, 1, 9].map((octave) => walk(10, { ...base, octave, seed: 4 })),
    // Reset mid-phrase, and a reset on the clock's frame.
    walk(20, { ...base, seed: 6 }, (f) => ({ inputs: { reset: on([7, 13])(f) } })),
    walk(10, { ...base, seed: 6 }, (f) => ({ inputs: { reset: f === 5 ? 1 : 0 } })),
    // Settings changed mid-phrase: a new key keeps the bar, a new seed starts over.
    walk(20, { ...base, seed: 2 }, (f) => ({ controls: f >= 9 ? { root: 'E', scaleName: 'minor' } : {} })),
    walk(20, { ...base, seed: 2 }, (f) => ({ controls: f >= 9 ? { seed: 3 } : {} })),
    walk(16, { ...base, seed: 2 }, (f) => ({ controls: f >= 6 ? { voiceLow: 60, voiceHigh: 72 } : {} })),
  ],
})
