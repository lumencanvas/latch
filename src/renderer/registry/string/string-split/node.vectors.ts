/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { input: 'a, b ,c,,d' }, controls: { separator: ',', trim: true, limit: 3 } },
    { inputs: { input: 'l1\nl2\nl3' }, controls: { separator: '\\n', trim: false, limit: 0 } },
    { inputs: { input: 'a,b' }, controls: { separator: ',', limit: 4294967296 } },
  ],
})
