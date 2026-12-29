/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(16, 0.1, {}, (f) => ({ inputs: { start: on([1, 3, 9])(f), stop: on([5, 6, 12])(f), reset: on([14])(f) } })),
    timed(8, 0.1, {}, (f) => ({ inputs: { start: on([0])(f), reset: on([0, 3])(f) } })),
  ],
})
