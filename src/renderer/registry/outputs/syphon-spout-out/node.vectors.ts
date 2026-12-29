/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): what it asks
 * of the pictures shared with other apps, each frame, and what it says of the answer.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // Shared before there's a texture, then with one; things that aren't textures share none.
    // Renamed and flipped; switched off (twice: let go of once), and on again; then Stop.
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: cam }, controls: { enabled: true, name: 'LATCH', flip: false }, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { texture: 'cam' }, controls: {} },
      { inputs: { texture: cam }, controls: { name: '  Wall  ', flip: true } },
      { inputs: { texture: cam }, controls: { name: '   ' } },
      { inputs: { texture: cam }, controls: { name: 7 } },
      { inputs: { texture: cam }, controls: { enabled: false } },
      { inputs: { texture: cam }, controls: { enabled: false } },
      { inputs: { texture: cam }, controls: { name: null } },
      { inputs: {}, controls: {}, stop: true },
      { inputs: { texture: cam }, controls: {} },
    ],
    // A computer that can't share, then one that can.
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 64, 48] }, { shareFail: 'Not on this computer' }] },
      { inputs: { texture: cam }, controls: {}, net: [{ shareFail: null }] },
    ],
  ],
})
