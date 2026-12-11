/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { object: { a: { b: [10, { c: 'deep' }] } }, path: 'a.b[1].c' }, controls: {} },
    { inputs: { object: { a: [1, 2, 3] }, path: 'a.length' }, controls: {} },
    { inputs: { object: { a: [1, 2, 3] }, path: 'a.01' }, controls: {} },
    { inputs: { object: { a: 'text' }, path: 'a.length' }, controls: { default: '{"x":1}' } },
    { inputs: { object: {} }, controls: { defaultPath: 'toString', default: 'nope' } },
    { inputs: { object: { a: { b: undefined } }, path: 'a.b' }, controls: { default: '[1,2]' } },
    { inputs: { object: { 7: 'seven' }, path: 7 }, controls: {} },
    { inputs: { object: { a: 1 }, path: Infinity }, controls: { default: 5 } },
  ],
})
