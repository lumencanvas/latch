/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    // Each channel passes through as it is, wired over its slider, unchecked; nullish falls through.
    { inputs: { r: 'red', g: null, b: [1], a: undefined }, controls: { r: 0.1, g: 0.2, b: 0.3, a: 0.4 } },
    { inputs: { r: NaN, g: true, b: {}, a: -0 }, controls: {} },
    { inputs: {}, controls: { r: null, g: '0.5', b: false, a: 2 } },
  ],
})
