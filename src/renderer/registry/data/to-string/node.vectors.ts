/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { value: { a: [1, { b: null }], c: 'x', d: {}, e: [] } }, controls: { format: 'json' } },
    { inputs: { value: '3.14159' }, controls: { format: 'fixed', precision: 3 } },
    { inputs: { value: 1e21 }, controls: { format: 'fixed', precision: 2 } },
    { inputs: { value: -0.0001 }, controls: { format: 'fixed', precision: 2 } },
    { inputs: { value: [1, [2, 3]] }, controls: { format: 'default' } },
  ],
})
