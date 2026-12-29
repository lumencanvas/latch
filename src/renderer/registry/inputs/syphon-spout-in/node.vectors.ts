/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): another app's
 * picture as a texture, as it comes, changes size and goes.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  net: [
    // Waiting; there, another size, gone and back; another source, flipped; off (twice) and on; Stop.
    [
      { inputs: {}, controls: {} },
      { inputs: {}, controls: { enabled: true, source: '', flip: false }, net: [{ sharedPicture: [64, 48] }] },
      { inputs: {}, controls: {} },
      { inputs: {}, controls: {}, net: [{ sharedPicture: [32, 32] }] },
      { inputs: {}, controls: {}, net: [{ sharedPicture: null }] },
      { inputs: {}, controls: { source: ' Arena: Composition ', flip: true }, net: [{ sharedPicture: [64, 48] }] },
      { inputs: {}, controls: { enabled: false } },
      { inputs: {}, controls: { enabled: false } },
      { inputs: {}, controls: { source: null } },
      { inputs: {}, controls: {}, stop: true },
      { inputs: {}, controls: {} },
    ],
    // A computer that can't, then one that can.
    [
      { inputs: {}, controls: {}, net: [{ sharedPicture: [64, 48] }, { shareFail: 'Not on this computer' }] },
      { inputs: {}, controls: {}, net: [{ shareFail: null }] },
    ],
  ],
})
