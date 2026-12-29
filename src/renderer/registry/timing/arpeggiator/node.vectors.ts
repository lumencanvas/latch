/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): every mode
 * over one to four octaves, held notes unsorted, doubled, single or with junk in them, the scale's
 * triad when nothing is held, random mode's seeds, and notes, mode and seed changed mid-pattern.
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const MODES = ['up', 'down', 'updown', 'downup', 'random', 'order']
const base = { mode: 'up', octaves: 1, velocity: 100, root: 'C', scaleName: 'major', seed: 0 }

/** `n` frames, the clock rising every other one, `notes` held throughout unless a frame says. */
const play = (n: number, controls: Record<string, unknown>, notes: unknown, at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown> } = () => ({})) =>
  timed(n, 0.1, controls, (f) => {
    const s = at(f)
    return { inputs: { clock: f % 2, notes, ...s.inputs }, controls: s.controls }
  })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    ...MODES.flatMap((mode) => [1, 2, 3].map((octaves) => play(26, { ...base, mode, octaves }, [60, 64, 67]))),
    ...MODES.map((mode) => play(14, { ...base, mode, octaves: 4 }, [67, 60, 72, 64, 60])),
    // One note and two: updown and downup have no middle to come back through.
    ...MODES.flatMap((mode) => [[62], [62, 69]].map((notes) => play(10, { ...base, mode, seed: 2 }, notes))),
    // Junk among the notes (dropped), fractions (rounded), and nothing held (the scale's triad).
    play(12, base, ['a', 61, null, 62.6, NaN, Infinity, '64', 70.5]),
    ...[[], undefined, 'C E G', { 0: 60 }].map((notes) => play(8, { ...base, root: 'F#', scaleName: 'dorian' }, notes)),
    ...['H', 'chromatic'].map((scaleName) => play(6, { ...base, scaleName, root: scaleName === 'H' ? 'H' : 'Bb' }, [])),
    // Random mode's seeds (a NaN one never equals itself, so the rng is remade every frame),
    // and a reset starting its stream over.
    ...[0, 1, 7, 2.5, '3', NaN].map((seed) => play(20, { ...base, mode: 'random', octaves: 2, seed }, [60, 63, 67, 70])),
    play(24, { ...base, mode: 'random', seed: 5 }, [48, 55, 60], (f) => ({ inputs: { reset: on([11])(f) } })),
    // Held notes change mid-pattern (the position is kept), and the mode or octaves change (a new
    // arpeggiator), and a reset.
    play(24, { ...base, mode: 'updown' }, [60, 64, 67, 71], (f) => ({ inputs: f >= 9 ? { notes: [62, 65] } : {} })),
    play(24, { ...base, mode: 'up' }, [60, 64, 67], (f) => ({ controls: f >= 9 ? { mode: 'down', octaves: 2 } : {} })),
    play(16, { ...base, mode: 'downup', octaves: 2 }, [57, 60, 64], (f) => ({ inputs: { reset: on([6, 7])(f) } })),
    // A mode bellows doesn't have throws, every frame, until one it has.
    play(8, { ...base, mode: 'bogus' }, [60, 64], (f) => ({ controls: f >= 4 ? { mode: 'down' } : {} })),
    // Velocity is passed on as it's set, clamped only when a number.
    ...[64, -3, 200, '90', 'x', true].map((velocity) => play(4, { ...base, velocity }, [60])),
  ],
})
