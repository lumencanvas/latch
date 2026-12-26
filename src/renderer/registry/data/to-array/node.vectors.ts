/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { value: ' a , b ,c' }, controls: { mode: 'split', separator: ',', trim: true } },
    { inputs: { value: 'l1\nl2' }, controls: { mode: 'split', separator: '\\n' } },
    { inputs: { value: 'abc' }, controls: { mode: 'split', separator: '' } },
    { inputs: { value: { length: 3, 0: 'a', 2: 'c' } }, controls: { mode: 'from' } },
    { inputs: { value: { length: '2', 1: 'b' } }, controls: { mode: 'from' } },
    { inputs: { value: { length: -1 } }, controls: { mode: 'from' } },
    { inputs: { value: { a: 1 } }, controls: { mode: 'from' } },
    { inputs: { value: 'abc' }, controls: { mode: 'from' } },
  ],
})
