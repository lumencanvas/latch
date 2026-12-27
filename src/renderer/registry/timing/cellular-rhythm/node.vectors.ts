/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): rules and
 * widths clocked across several generations, random starts per seed, the Rule input over the
 * control, and resets, including one on the frame a setting changes (which isn't read then).
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const base = { rule: 110, width: 16, start: 'single', seed: 0 }

/** `n` frames, the clock rising every other one. */
const run = (n: number, controls: Record<string, unknown>, at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown> } = () => ({})) =>
  timed(n, 0.1, controls, (f) => {
    const s = at(f)
    return { inputs: { clock: f % 2, ...s.inputs }, controls: s.controls }
  })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    ...[30, 90, 110, 184, 0, 255, 45.5].map((rule) => run(40, { ...base, rule, width: 5 })),
    ...[4, 7, 64, 2, 99].map((width) => run(30, { ...base, rule: 30, width })),
    ...[0, 1, 42, 9999, 2.5].map((seed) => run(40, { ...base, start: 'random', seed, width: 6 })),
    run(12, { ...base, start: 'bogus', width: 4 }),
    // The Rule input over the control, changing mid-run (a new automaton).
    run(30, { ...base, width: 4 }, (f) => ({ inputs: { rule: f < 13 ? 90 : 150 } })),
    run(10, { ...base, width: 4 }, (f) => ({ inputs: { rule: [300, -4, '30', 'x', null][f % 5] } })),
    // Resets, and a reset rising with the clock on the frame the rule changes: the build skips
    // reading it, so the next frame, still high, sees it rise and builds again, and the clock after
    // that plays step 0 again rather than step 1.
    run(30, { ...base, width: 4, rule: 30 }, (f) => ({ inputs: { reset: on([9, 10, 17])(f) } })),
    run(20, { ...base, width: 4, rule: 30 }, (f) => ({ inputs: { reset: on([7, 8, 9])(f) }, controls: f >= 7 ? { rule: 90 } : {} })),
    // A seed change matters only to a random start, but rebuilds either way.
    run(20, { ...base, width: 5, start: 'random', seed: 1 }, (f) => ({ controls: f >= 9 ? { seed: 2 } : {} })),
    run(20, { ...base, width: 5, seed: 1 }, (f) => ({ controls: f >= 9 ? { seed: 2 } : {} })),
  ],
})
