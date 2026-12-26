/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { input: 'Date: 2026-12-10' }, controls: { pattern: '(?<y>\\d{4})-(\\d\\d)-(\\d\\d)?(x)?', flags: 'g' } },
    { inputs: { input: 'HELLO' }, controls: { pattern: 'hel+o', flags: 'i' } },
    { inputs: { input: 'a\nb' }, controls: { pattern: '^b$', flags: 'm' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'b', flags: 'y' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 'iu' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 'q' } },
    { inputs: { input: 'abc' }, controls: { pattern: 'a', flags: 3 } },
  ],
})
