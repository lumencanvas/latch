/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { input: '{"a":{"b":[10,{"c":"deep"}]}}' }, controls: { path: 'a.b[1].c' } },
    { inputs: { input: '{"items":[1,2,3]}' }, controls: { path: 'items.length' } },
    { inputs: { input: '{"a":{"b":null}}' }, controls: { path: 'a.b.c' } },
    { inputs: { input: '{"a":{"u":null}}' }, controls: { path: ' a' } },
    { inputs: { input: '{"a":1}' }, controls: { path: 'toString' } },
    { inputs: { input: '{"a":1}' }, controls: { path: 5 } },
    { inputs: { input: '{"a":1,}' }, controls: { path: '' } },
    { inputs: { input: '[1,2' }, controls: { path: '' } },
    { inputs: { input: '{"a":[1,2,{"b":tru}]}' }, controls: { path: 'a' } },
    { inputs: { input: '"😀' }, controls: { path: '' } },
    { inputs: { input: { a: [5, 6] } }, controls: { path: 'a[1]' } },
    { inputs: { input: 'NaN' }, controls: { path: '' } },
  ],
})
