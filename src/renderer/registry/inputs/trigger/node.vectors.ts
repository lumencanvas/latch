/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    [false, true, true, false, 1, 'yes', 0, true].map((value) => ({ inputs: {}, controls: { outputType: 'boolean', value } })),
    ['number', 'string', 'json', 'json', 'json', 'timestamp', 'other', 7].flatMap((outputType) => [
      { inputs: {}, controls: { outputType, value: true, stringValue: 'hello', jsonValue: outputType === 7 ? 5 : '{"a":[1,2]}' } },
      { inputs: {}, controls: { outputType, value: false, stringValue: 'hello', jsonValue: '{bad' } },
    ]),
    [{ jsonValue: '{bad' }, { jsonValue: 42 }, { jsonValue: ['1'] }, { jsonValue: null }, { stringValue: 5 }].flatMap((c) => [
      { inputs: {}, controls: { outputType: 'stringValue' in c ? 'string' : 'json', value: true, ...c } },
      { inputs: {}, controls: { outputType: 'json', value: false } },
    ]),
  ],
})
