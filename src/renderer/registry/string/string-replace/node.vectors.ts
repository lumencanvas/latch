/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { input: 'a1b22c333' }, controls: { search: '(\\d+)', replace: '<$1>', useRegex: true, replaceAll: true } },
    { inputs: { input: 'a1b22c333' }, controls: { search: '\\d', replace: "[$&|$`|$']", useRegex: true, replaceAll: false } },
    { inputs: { input: 'aXbXc' }, controls: { search: 'X', replace: '$&$1', useRegex: false, replaceAll: false } },
    { inputs: { input: 'abc' }, controls: { search: '', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: 'abc' }, controls: { search: 'x*', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: 'abc' }, controls: { search: '(', replace: '-', useRegex: true, replaceAll: true } },
    { inputs: { input: '😀a😀' }, controls: { search: '.', replace: '_', useRegex: true, replaceAll: true } },
    { inputs: { input: 'a.b.c', search: '.' }, controls: { replace: '', useRegex: false, replaceAll: true } },
  ],
})
