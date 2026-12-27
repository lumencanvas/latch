/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): walks on the
 * clock over seeds, scales and ranges; leap, repeat and gravity at their ends and as the loose
 * values a control can hold; a repeat penalty bellows refuses; resets and settings changed mid-walk.
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const base = { root: 'C', scaleName: 'major', octaveRange: 2, leapChance: 0.25, repeatPenalty: 0.5, gravity: 0.3, velocity: 100, seed: 0 }

/** `n` frames, the clock rising every other one. */
const walk = (n: number, controls: Record<string, unknown>, at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown> } = () => ({})) =>
  timed(n, 0.1, controls, (f) => {
    const s = at(f)
    return { inputs: { clock: f % 2, ...s.inputs }, controls: s.controls }
  })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    walk(40, base),
    ...[1, 2, 3, 77, 9999, 0.5].map((seed) => walk(30, { ...base, seed })),
    ...[1, 3, 0, 5, 2.5].map((octaveRange) => walk(24, { ...base, octaveRange, seed: 4 })),
    ...['minor pentatonic', 'chromatic', 'blues', 'bebop major', 'whole tone'].map((scaleName) => walk(24, { ...base, scaleName, root: 'G', seed: 6 })),
    ...[0, 1, 0.9, '0.5', 'x', true, -0.1].map((leapChance) => walk(20, { ...base, leapChance, seed: 8 })),
    ...[0, 1, '0.25', 1.5, -0.5, 'x'].map((repeatPenalty) => walk(20, { ...base, repeatPenalty, seed: 9 })),
    ...[0, 1, 1 / 3, '2', 'x', true, -1].map((gravity) => walk(20, { ...base, gravity, seed: 10 })),
    // A refused setting fixed mid-walk; resets; a new key or seed mid-walk.
    walk(16, { ...base, repeatPenalty: 2 }, (f) => ({ controls: f >= 7 ? { repeatPenalty: 0.5 } : {} })),
    // Refused mid-walk and then put back: the failed rebuild has already swapped the rng, and the
    // settings are back to what the matrix was built for, so the walk goes on on the new stream.
    walk(24, { ...base, seed: 3 }, (f) => ({ controls: f >= 7 && f < 11 ? { repeatPenalty: 2 } : {} })),
    walk(24, { ...base, seed: 12 }, (f) => ({ inputs: { reset: on([9, 16])(f) } })),
    walk(24, { ...base, seed: 12 }, (f) => ({ controls: f >= 10 ? { root: 'D', scaleName: 'dorian' } : {} })),
    walk(24, { ...base, seed: 12 }, (f) => ({ controls: f >= 10 ? { octaveRange: 3 } : {} })),
    ...[64, -3, 200, '90', 'x'].map((velocity) => walk(4, { ...base, velocity })),
  ],
})
