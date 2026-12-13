/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Transform
 * 2D on the shared `_transform2d` effect material (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 320, 180] }] },
      { inputs: { texture: cam }, controls: { rotate: 90, translateX: 0.1, translateY: -0.2, scaleX: 2, scaleY: 0.5 } },
    ],
    // Rotation through (rotate * π) / 180 with JavaScript's `*` (a string, an array, text that isn't
    // a number); the vectors' components raw; the pivot, which has no control (only saved data sets
    // it), from the controls only (null: 0.5).
    [
      { inputs: { texture: cam }, controls: { rotate: '45' }, net: [{ texture: ['cam', 8, 8] }] },
      { inputs: { texture: cam }, controls: { rotate: [30] } },
      { inputs: { texture: cam }, controls: { rotate: 'abc' } },
      { inputs: { texture: cam, rotate: 10 }, controls: { rotate: 20 } },
      { inputs: { texture: cam, rotate: null }, controls: { rotate: 20 } },
      { inputs: { texture: cam }, controls: { translateX: '0.5', translateY: true, scaleX: null, scaleY: {} } },
      { inputs: { texture: cam, scaleX: 3 }, controls: { pivotX: null, pivotY: '0.25' } },
    ],
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 4, 4] }, { gfxCompileFail: 'ERROR: transform' }] },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
