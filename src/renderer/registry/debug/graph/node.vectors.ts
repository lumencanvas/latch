/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Graph is
 * left out of the generated grid (`NO_GRID`): it makes a point for each count below Points, and
 * the grid sets Points to 1e21. Here, Points as JavaScript's `<` reads it, and each point's X and
 * Y passed on as given (`?? 0`).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const xy = {
  x0: 1, y0: 2,
  x1: -0, y1: NaN,
  x2: 'a', y2: null,
  x3: [1], y3: { b: 2 },
  x4: true, y4: undefined,
  x5: Infinity, y5: '',
  x6: 6, y6: 7,
  x7: 8, y7: 9,
}

// Points counted as `i < pointCount` counts: numbers (a fraction rounds up), strings, booleans,
// arrays and objects as their numbers; null and undefined are 1 (`?? 1`). Past 8 (its view's most)
// a point has no port, so it reads 0, 0.
const counts: unknown[] = [undefined, null, 1, 3, 8, 9, 0, -1, 2.5, NaN, -Infinity, '2', ' 4 ', '3abc', '', true, false, [2], [], [1, 2], {}]

export default defineVectors({
  extra: [
    ...counts.map((pointCount) => ({ inputs: xy, controls: { pointCount } })),
    // No inputs: each point is 0, 0.
    { inputs: {}, controls: { pointCount: 3 } },
  ],
})
