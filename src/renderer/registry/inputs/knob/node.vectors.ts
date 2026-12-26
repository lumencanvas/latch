/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: {}, controls: { value: 0.25, min: '2', max: 4 } },
    { inputs: {}, controls: { value: '0.5', min: -1, max: '3' } },
    { inputs: {}, controls: { value: [0.5], min: null, max: true } },
    { inputs: {}, controls: { value: 'x', min: 1, max: 2 } },
  ],
})
