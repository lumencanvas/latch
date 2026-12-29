/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // The grid's `visible` is Show Grid as given, whatever it is.
    [true, NaN, 'x', 0, undefined, false, true].map((showGrid) => ({ inputs: {}, controls: { showGrid, backgroundColor: '#102030' } })),
  ],
})
