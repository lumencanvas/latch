/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(30, 1 / 60, { count: 4, spacing: 50 }, (f) => ({ inputs: { trigger: on([1, 20])(f) } })),
    timed(30, 1 / 60, { count: 6, spacing: 3, unit: 'frames' }, (f) => ({ inputs: { trigger: on([0])(f), stop: on([10])(f) } })),
    // Stop before any trigger: its edge isn't read, so a held Stop counts later.
    timed(20, 1 / 60, { count: 3, spacing: 0 }, (f) => ({ inputs: { stop: f < 6 ? 1 : 0, trigger: on([3])(f) } })),
    timed(20, 1 / 60, { count: 3, spacing: 0 }, (f) => ({ inputs: { stop: on([0, 1, 2, 3, 4, 5, 9])(f), trigger: on([3])(f) } })),
    timed(16, 1 / 60, { count: 2.5, spacing: -10, unit: 'ms' }, (f) => ({ inputs: { trigger: on([0, 8])(f) }, frame: f * 3 })),
    timed(12, 0.1, { count: 0, spacing: 'x', unit: 7 }, (f) => ({ inputs: { trigger: on([1])(f) } })),
    // The clock stalls while frames go on.
    timed(14, 1 / 60, { count: 3, spacing: 100 }, (f) => ({ inputs: { trigger: on([0])(f) }, perfNow: f < 8 ? 1000 : 1200 + f })),
  ],
})
