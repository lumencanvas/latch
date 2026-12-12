/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: {}, controls: { start: 0, end: 1, step: 0.1 } },
    { inputs: {}, controls: { start: 0.5, end: -2, step: 0.25 } },
    { inputs: {}, controls: { start: 1e-7, end: 1e-6, step: 1e-7 } },
    { inputs: {}, controls: { start: 0, end: 1e9, step: 1 } },
    { inputs: {}, controls: { start: 3, end: 3, step: 0 } },
  ],
})
