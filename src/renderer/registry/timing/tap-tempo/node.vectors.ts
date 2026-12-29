/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].flatMap((t, i) => [
      { inputs: { tap: 1 }, controls: {}, dt: 0.05, t: 1 + t, frame: 2 * i },
      { inputs: { tap: 0 }, controls: {}, dt: 0.05, t: 1.05 + t, frame: 2 * i + 1 },
    ]),
    // A gap over 2 s restarts; Reset clears; only true or a positive number is a tap.
    [[0, true], [0.1, false], [0.4, true], [0.5, '1'], [0.6, 0], [2.7, 2], [3.1, 0], [3.3, 1], [3.4, 0], [3.5, -1], [3.6, 1]].map(([t, tap], f) => ({
      inputs: { tap, reset: f === 8 ? true : 0 }, controls: {}, dt: 0.1, t: 1 + (t as number), frame: f,
    })),
  ],
})
