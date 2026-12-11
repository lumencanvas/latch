/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(4, 1 / 60, {}, (f) => ({ frame: 5 + f })),
    timed(4, 1 / 60, {}, (f) => ({ frame: [3, 0, 4, 0][f] })),
  ],
})
