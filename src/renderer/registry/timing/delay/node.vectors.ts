/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(24, 0.05, { delay: 150 }, (f) => ({ inputs: { value: on([2, 3, 10])(f) } })),
    // Slow frames: a pulse and its fall come due together.
    [0, 0.01, 0.02, 0.3, 0.31, 0.6, 0.9].map((t, f) => ({ inputs: { value: [1, 0, 1, 0, 0, undefined, 2][f] }, controls: { delay: 100 }, dt: 0.1, t: 1 + t, frame: f })),
    [0, 0.01, 0.3, 0.31, 0.32].map((t, f) => ({ inputs: { value: [1, 0, 0, 0, 0][f] }, controls: { delay: 100 }, dt: 0.1, t: 1 + t, frame: f })),
    timed(10, 0.1, { delay: 0 }, (f) => ({ inputs: f % 3 ? { value: 'v' + f } : {} })),
    timed(6, 0.1, { delay: 20000 }, (f) => ({ inputs: { value: f } })),
  ],
})
