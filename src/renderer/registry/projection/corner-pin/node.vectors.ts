/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Corner Pin
 * on the scripted renderer (tests/helpers/fakeGfx.ts), each render logging the map back onto the
 * source's square. The last stories drag corners with the scripted output pointer: the corner
 * moved shows this frame (its overrides aren't laid on this runner's controls, so later frames
 * read the story's corners again).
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
    // Dragging with Edit on, on a 2:1 source (the pick radius is wider across): a press near the
    // bottom-left corner picks it up, keeping its offset under the pointer; dragged past the edge
    // it stops at 1; let go, it's released (committed). A press far from every corner, a press with
    // Edit off and the pointer still down when Edit comes on pick nothing; Edit going off mid-drag
    // releases. Pressed already when the node first runs: not a new press.
    [
      { inputs: { source: cam }, controls: { edit: true }, net: [{ texture: ['cam', 64, 32] }, { pointer: { presses: 4 } }] },
      {
        inputs: { source: cam }, controls: { edit: true },
        net: [{ pointer: { down: true, presses: 5, clickX: 0.02, clickY: 0.03, dragX: 0.02, dragY: 0.03 } }],
      },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { dragX: 0.3, dragY: 0.2 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { dragX: 1.7, dragY: -0.5 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: true, presses: 6, clickX: 0.5, clickY: 0.5 } }] },
      { inputs: { source: cam }, controls: { edit: false }, net: [{ pointer: { presses: 7, clickX: 0.98, clickY: 0.99 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { dragX: 0.9 } }] },
      {
        inputs: { source: cam }, controls: { edit: true, trX: 0.8, trY: 0.9 },
        net: [{ pointer: { presses: 8, clickX: 0.81, clickY: 0.92, dragX: 0.85, dragY: 0.95 } }],
      },
      { inputs: { source: cam }, controls: { edit: false, trX: 0.8, trY: 0.9 }, net: [{ pointer: { dragX: 0.6 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: false } }] },
    ],
    // The pick radius, 0.06 of the height, on a square source: a press exactly that far picks the
    // corner, one just further doesn't; between two corners as near, the later one.
    [
      { inputs: { source: cam }, controls: { edit: true }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: true, presses: 1, clickX: 0.036, clickY: 0.048 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: true, presses: 2, clickX: 0.0361, clickY: 0.048 } }] },
      { inputs: { source: cam }, controls: { edit: true, brX: 0.04 }, net: [{ pointer: { presses: 3, clickX: 0.02, clickY: 0 } }] },
      { inputs: { source: cam }, controls: { edit: true, brX: 0.04 }, net: [{ pointer: { down: false } }] },
    ],
    // 0.06 from a corner in real numbers, but Math.hypot rounds it to 0.060000000000000005: no
    // pick (a correctly rounded hypot would pick it); a hair nearer picks it.
    [
      { inputs: { source: cam }, controls: { edit: true }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: true, presses: 1, clickX: 0.0576, clickY: 0.0168 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: true, presses: 2, clickX: 0.0575, clickY: 0.0168 } }] },
    ],
  ],
})
