/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const WORDS = ['item10', 'Item2', 'item2', 'b', 'á', 'A', 'a', 'ä', 'Z', 'ß', 'ss', 'résumé', 'resume', '', ' ', 'co-op', 'coop', '日本', '😀', 'a01', 'a1', 'I', 'ı']
const MIXED = [3, '10', 'x', null, true, 2, { a: 1 }, [1, 2], ' 4 ', NaN, Infinity, -0, 0, '', undefined, 'abc', -1e21]
const NUMS = [5, -2, '3', 0.5, ' 7 ', 1e21, -0, 0, '1e3', '0x10', 12]

export default defineVectors({
  extra: [
    ...(['auto', 'numeric', 'alphabetic', 'natural'] as const).flatMap((type) =>
      (['ascending', 'descending'] as const).flatMap((direction) =>
        [WORDS, MIXED, NUMS, ['b', 'a', 'c'], [], [1], [10, 9, 1, 100]].map((array) => ({ inputs: { array }, controls: { type, direction } })),
      ),
    ),
    // Only 'descending' sorts down; anything else is ascending.
    ...['bogus', 0, null, 'Descending'].map((direction) => ({ inputs: { array: [2, 'b', 10, 'a'] }, controls: { direction } })),
    // A sparse array: holes and undefined go last, uncompared.
    // eslint-disable-next-line no-sparse-arrays
    { inputs: { array: [3, , 1, undefined, 2] }, controls: {} },
  ],
})
