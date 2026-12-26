/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Mesh Warp
 * on the scripted renderer (tests/helpers/fakeGfx.ts), each render logging the grid packed five to
 * a row. The last story drags a point with the scripted output pointer: the moved grid is the
 * node's override, which it reads back on later frames.
 *
 * A saved grid of another size is resampled and kept as an override, then committed. The app
 * holds that override across later frames here and the native story runner doesn't (the engine
 * does: latch-core's `a_node_sets_clears_and_commits_its_own_overrides`), so each resample ends
 * its story.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const bent3 = [0, 0, 0.5, 0.1, 1, 0, 0.1, 0.5, 0.55, 0.6, 0.9, 0.5, 0, 1, 0.5, 0.9, 1, 1]

export default defineVectors({
  net: [
    // No texture, then one; grid sizes (clamped 2–5, rounded, text; nonsense and anything rounding to 0 or -0 to 3); a saved grid
    // of the size in use, and saved values that aren't a grid (a string in it, the wrong length,
    // not a list, Infinity), each drawn as the flat grid; Edit on.
    [
      { inputs: {}, controls: {} },
      { inputs: { source: 0 }, controls: {} },
      { inputs: { source: 'cam' }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: cam }, controls: { grid: '2', edit: true } },
      { inputs: { source: cam }, controls: { grid: '5' } },
      { inputs: { source: cam }, controls: { grid: '9' } },
      { inputs: { source: cam }, controls: { grid: 'x', edit: 'yes' } },
      { inputs: { source: cam }, controls: { grid: 4.4 } },
      { inputs: { source: cam }, controls: { grid: '0x2' } },
      { inputs: { source: cam }, controls: { grid: '0' } },
      { inputs: { source: cam }, controls: { grid: '-0.3' } },
      { inputs: { source: cam }, controls: { grid: '-4' } },
      { inputs: { source: cam }, controls: { grid: '3', points: bent3 } },
      { inputs: { source: cam }, controls: { grid: '3', points: [...bent3.slice(0, 17), '1'] } },
      { inputs: { source: cam }, controls: { grid: '3', points: bent3.slice(0, 10) } },
      { inputs: { source: cam }, controls: { grid: '3', points: 'bent' } },
      { inputs: { source: cam }, controls: { grid: '3', points: [...bent3.slice(0, 17), Infinity] } },
      { inputs: { source: cam }, controls: { grid: '2', points: [0, 0, 1, 0, 0, 1, 1, 1], edit: 0 } },
      { inputs: { source: { $texture: 'zero' } }, controls: {}, net: [{ texture: ['zero', 0, 0] }] },
    ],
    // A bent 3 × 3 grid shown at 5 × 5: resampled to keep its shape.
    [
      { inputs: { source: cam }, controls: { grid: '3', points: bent3 }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { grid: '5', points: bent3 } },
    ],
    // And at 2 × 2, from a saved 4 × 4 one.
    [
      {
        inputs: { source: cam },
        controls: { grid: '2', points: [0, 0, 0.3, 0.05, 0.7, 0, 1, 0.1, 0, 0.3, 0.35, 0.4, 0.6, 0.3, 1, 0.33, 0.05, 0.66, 0.3, 0.7, 0.66, 0.6, 0.9, 0.66, 0, 1, 0.33, 0.95, 0.66, 1, 1, 0.9] },
        net: [{ texture: ['cam', 32, 32] }],
      },
    ],
    // On a 3:2 source with Edit on: a press beside the middle point picks it up, keeping its
    // offset; dragged, the grid holds the moved point from frame to frame; let go, released; then a
    // corner picked and dragged past the edge (stopping at 0 and 1), released by Edit going off,
    // and the moved grid shown at 2 × 2.
    [
      { inputs: { source: cam }, controls: { edit: true }, net: [{ texture: ['cam', 48, 32] }] },
      {
        inputs: { source: cam }, controls: { edit: true },
        net: [{ pointer: { down: true, presses: 1, clickX: 0.52, clickY: 0.49, dragX: 0.52, dragY: 0.49 } }],
      },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { dragX: 0.7, dragY: 0.3 } }] },
      { inputs: { source: cam }, controls: { edit: true }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true } },
      {
        inputs: { source: cam }, controls: { edit: true },
        net: [{ pointer: { down: true, presses: 2, clickX: 0.98, clickY: 0.97, dragX: 1.4, dragY: -2 } }],
      },
      { inputs: { source: cam }, controls: { edit: false } },
      { inputs: { source: cam }, controls: { edit: false, grid: '2' } },
    ],
    // The grid shrinks under a held point: the move writes past the end of the smaller grid,
    // which grows as a JS array does, with holes. 3 × 3 to 2 × 2 holding point 7: 16 entries,
    // not a grid, so the next frame starts again from home.
    [
      { inputs: { source: cam }, controls: { edit: true }, net: [{ texture: ['cam', 32, 32] }] },
      {
        inputs: { source: cam }, controls: { edit: true },
        net: [{ pointer: { down: true, presses: 1, clickX: 0.5, clickY: 0.98, dragX: 0.5, dragY: 0.98 } }],
      },
      { inputs: { source: cam }, controls: { edit: true, grid: '2' }, net: [{ pointer: { dragX: 0.6, dragY: 0.9 } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '2' }, net: [{ pointer: { dragX: 0.7, dragY: 0.8 } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '2' }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '2' } },
    ],
    // 4 × 4 to 3 × 3 holding point 15: 32 entries with holes, a 4 × 4's length.
    [
      { inputs: { source: cam }, controls: { edit: true, grid: '4' }, net: [{ texture: ['cam', 32, 32] }] },
      {
        inputs: { source: cam }, controls: { edit: true, grid: '4' },
        net: [{ pointer: { down: true, presses: 1, clickX: 0.99, clickY: 0.99, dragX: 0.99, dragY: 0.99 } }],
      },
      { inputs: { source: cam }, controls: { edit: true, grid: '3' }, net: [{ pointer: { dragX: 0.9, dragY: 0.9 } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '3' }, net: [{ pointer: { dragX: 0.8, dragY: 0.8 } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '3' }, net: [{ pointer: { down: false } }] },
      { inputs: { source: cam }, controls: { edit: true, grid: '3' } },
    ],
    // The context lost and back; a failed compile tried again each frame.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 16, 16] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      { inputs: { source: cam }, controls: { grid: '4' } },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
