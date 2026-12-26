/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: {}, controls: { normalizedX: 0.1, normalizedY: '0.9', minX: 'a', maxX: 3, minY: -5, maxY: 5 } },
    { inputs: {}, controls: { normalizedX: null, normalizedY: false, minX: 10, maxX: 0, minY: undefined, maxY: '7' } },
  ],
})
