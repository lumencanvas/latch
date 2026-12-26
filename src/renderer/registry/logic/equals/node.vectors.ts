/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { a: 5 }, controls: { b: '5', strict: true } },
    { inputs: { a: '5' }, controls: { b: '5', strict: true } },
    { inputs: { a: [1, { b: [2] }], b: [1, { b: [2] }] }, controls: { strict: true } },
    { inputs: { a: { x: 1, y: 2 }, b: { y: 2, x: 1 } }, controls: { strict: true } },
    { inputs: { a: '1', b: 1 }, controls: { strict: false } },
    { inputs: { a: NaN, b: NaN }, controls: { strict: true } },
  ],
})
