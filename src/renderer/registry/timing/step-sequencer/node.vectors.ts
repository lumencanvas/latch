/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    ...['Forward', 'Backward', 'Ping-Pong', 'Random', 'Sideways', 7].map((mode) =>
      timed(24, 0.1, { mode, steps: 5, stepValues: [1, 0, '0.9', 'x', [1]] }, (f) => ({ inputs: { clock: f % 2, reset: on([17])(f) } }))),
    timed(20, 0.1, { mode: 'Ping-Pong', steps: 1 }, (f) => ({ inputs: { clock: f % 2 } })),
    timed(24, 0.1, { mode: 'Forward', stepValues: { 0: 1 } }, (f) => ({ inputs: { clock: f % 2 }, controls: { steps: f < 10 ? 8 : 3 } })),
    timed(10, 0.1, { mode: 'Backward', steps: 70.6 }, (f) => ({ inputs: { clock: f % 2, reset: f === 4 ? 1 : 0 } })),
  ],
})
