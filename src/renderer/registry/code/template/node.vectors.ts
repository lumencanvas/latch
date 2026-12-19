/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { a: 1.5, b: 7, c: 'hi', d: [1, { x: 2 }] }, controls: { template: '{{a}}|{{b}}|{{c}}|{{d}}|{{e}}|{{time}}|{{frame}}' } },
    { inputs: { a: null, b: undefined, c: true, d: -0 }, controls: { template: '[{{a}}][{{b}}][{{c}}][{{d}}][{{ a }}][{{a}][{{{c}}}]' } },
    { inputs: { a: NaN, b: Infinity, c: 1e21, d: -2.345 }, controls: { template: '{{a}} {{b}} {{c}} {{d}} {{A}} {{a_1}} {{é}}' } },
    { inputs: {}, controls: { template: '{{constructor}} {{toString}} {{__proto__}} {{hasOwnProperty}}' } },
    { inputs: { a: 'x' }, controls: { template: 42 } },
    { inputs: { a: 'x' }, controls: { template: 0 } },
    { inputs: { a: 'x' }, controls: { template: ['{{a}}'] } },
    { inputs: { a: '😀', time: 'mine', frame: 3 }, controls: { template: '😀{{a}}{{time}}{{frame}}' } },
  ],
})
