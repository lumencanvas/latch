/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Corner Pin
 * on the scripted renderer (tests/helpers/fakeGfx.ts). No pointer reaches it here, so no handle is
 * ever picked up (`u_active` -1); each render logs the map back onto the source's square.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture (nothing, a falsy one, one that isn't a texture), then one at home; corners moved
    // into a keystone, a parallelogram (the affine branch), two corners on one point (no
    // perspective solved, so the map is the identity's), typed as text, -0, and Edit on.
    [
      { inputs: {}, controls: {} },
      { inputs: { source: 0 }, controls: {} },
      { inputs: { source: 'cam' }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: cam }, controls: { blX: 0.1, blY: 0.05, brX: 0.95, brY: 0.12, trX: 0.8, trY: 0.9, tlX: 0.15, tlY: 1 } },
      { inputs: { source: cam }, controls: { blX: 0.2, brX: 1.2, trX: 1, tlX: 0, edit: true } },
      { inputs: { source: cam }, controls: { trX: 1, trY: 0 } },
      { inputs: { source: cam }, controls: { blX: '0.25', tlY: '0.75', brY: -0, edit: 'yes' } },
      { inputs: { source: cam }, controls: { blX: null, brX: 'x', trX: 2, tlY: -1, edit: 0 } },
      { inputs: { source: { $texture: 'zero' } }, controls: {}, net: [{ texture: ['zero', 0, 0] }] },
    ],
    // Three corners in a line, then corners that can't be solved at all: the error, and the
    // identity drawn; moving one out clears it.
    [
      { inputs: { source: cam }, controls: { blX: 0, blY: 0, brX: 0.5, brY: 0.5, trX: 1, trY: 1 }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { blX: 'Infinity' } },
      { inputs: { source: cam }, controls: { blX: 1e200, brX: -1e200, trY: 1e200 } },
      { inputs: { source: cam }, controls: {} },
    ],
    // The context lost and back; a failed compile tried again each frame.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 16, 16] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      { inputs: { source: cam }, controls: { blX: 0.2 } },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
