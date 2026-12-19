/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(20, 0.1, { mode: 'loop', rate: 2.5, from: -1, to: 3 }),
    timed(20, 0.1, { mode: 'loop', rate: -1.5 }, (f) => ({ inputs: { reset: on([12])(f) } })),
    timed(20, 0.1, { mode: 'once', duration: 0.35 }, (f) => ({ inputs: { start: on([2, 12])(f) } })),
    timed(12, 0.1, { mode: 'once', duration: 0, autoStart: true }),
    timed(16, 0.1, { duration: 0.5, autoStart: true }, (f) => ({ controls: { mode: f < 8 ? 'once' : 'loop' } })),
    timed(10, -0.1, { mode: 'loop', rate: 1 }),
  ],
})
