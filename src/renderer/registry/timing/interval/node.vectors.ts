/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(30, 0.1, { interval: 250, enabled: true }),
    timed(20, 0.1, { interval: 300 }, (f) => ({ controls: { enabled: f < 6 || f > 9 } })),
    // A stall: time jumps far past several periods.
    [0, 0.1, 0.2, 0.3, 5, 5.1, 5.2, 5.3, 5.4].map((t, f) => ({ inputs: {}, controls: { interval: 250 }, dt: 0.1, t: 1 + t, frame: f })),
    timed(8, 0.1, { interval: -5 }),
    timed(8, 0.1, { interval: 'x' }),
  ],
})
