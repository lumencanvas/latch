/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts):
 * Displacement on the shared `_displacement` effect material (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const map = { $texture: 'map' }

export default defineVectors({
  net: [
    // No texture; a texture with no map, a falsy one, one that isn't a texture (each passes the
    // texture through); both.
    [
      { inputs: { displacement: map }, controls: {}, net: [{ texture: ['cam', 64, 48] }, { texture: ['map', 16, 16] }] },
      { inputs: { texture: cam }, controls: {} },
      { inputs: { texture: cam, displacement: 0 }, controls: {} },
      { inputs: { texture: cam, displacement: 'map' }, controls: {} },
      { inputs: { texture: cam, displacement: map }, controls: {} },
    ],
    // Channel through `channelMap[channel] ?? 3`: each key, a missing one (3), inherited ones (0 to
    // WebGL), null (rg). Strength raw.
    [
      { inputs: { texture: cam, displacement: map }, controls: { channel: 'r' }, net: [{ texture: ['cam', 8, 8] }, { texture: ['map', 8, 8] }] },
      { inputs: { texture: cam, displacement: map }, controls: { channel: 'rgb' } },
      { inputs: { texture: cam, displacement: map }, controls: { channel: 'nope' } },
      { inputs: { texture: cam, displacement: map }, controls: { channel: 'valueOf' } },
      { inputs: { texture: cam, displacement: map }, controls: { channel: '__proto__' } },
      { inputs: { texture: cam, displacement: map }, controls: { channel: null } },
      { inputs: { texture: cam, displacement: map }, controls: { channel: 1 } },
      { inputs: { texture: cam, displacement: map }, controls: { strength: '0.3' } },
      { inputs: { texture: cam, displacement: map, strength: null }, controls: { strength: [0.2] } },
    ],
    [
      { inputs: { texture: cam, displacement: map }, controls: {}, net: [{ texture: ['cam', 4, 4] }, { texture: ['map', 4, 4] }, { gfxLost: true }] },
      { inputs: { texture: cam, displacement: map }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
