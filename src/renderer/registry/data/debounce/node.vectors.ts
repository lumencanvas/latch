/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  // dt 1/16 s: a 125 ms Delay or Interval is exactly two frames, so `>=` boundaries land.
  sequences: [
    // Settles on the boundary; a change back to the settled value while one is pending restarts
    // the wait for it; an equal new array, NaN again, and the same keys in another order are no
    // change.
    timed(24, 0.0625, { delay: 125 }, (f) => ({
      inputs: { value: [1, 1, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, [1, 2], [1, 2], [1, 2], 4, NaN, NaN, NaN, NaN, { a: 1, b: 2 }, { b: 2, a: 1 }, { b: 2, a: 1 }, { b: 2, a: 1 }][f] },
    })),
    // A wired Delay: '62.5' parsed, text falls back to 300 (not the control), below 0 is 0.
    timed(12, 0.0625, { delay: 125 }, (f) => ({
      inputs: { value: [1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5][f], delay: [undefined, undefined, '62.5', '62.5', '62.5', 'x', 'x', 'x', 'x', -5, -5, -5][f] },
    })),
  ],
})
