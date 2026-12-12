/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // Leading edge; a falling edge through at once; the trailing edge passing the last pending
    // value on the boundary; a falling value while one is pending waits; -0 is 0; null and
    // false are low; an equal new array is no change.
    timed(18, 0.0625, { interval: 250 }, (f) => ({
      inputs: { value: [1, 0, 1, 2, 2, 2, 3, 0, 0, -0, null, false, false, false, [5], [5], 6, 6][f] },
    })),
    // A wired Interval: text falls back to 100, below 0 is 0 (every change passes).
    timed(10, 0.0625, { interval: 250 }, (f) => ({
      inputs: { value: [1, 2, 3, 3, 4, 5, 6, 7, 8, 9][f], interval: ['x', 'x', 'x', 'x', -1, -1, -1, 125, 125, 125][f] },
    })),
  ],
})
