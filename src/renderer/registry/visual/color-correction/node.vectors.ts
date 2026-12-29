/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Color
 * Correction on the shared `_color_correct` effect material (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture, then one (the render takes its size from u_texture), a resize.
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: 'cam' }, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 640, 360] }] },
      { inputs: { texture: { $texture: 'b' } }, controls: {}, net: [{ texture: ['b', 7, 9] }] },
    ],
    // Hue: a wired finite number is turns; anything else wired falls to the slider's degrees / 360
    // (a string, an array, null: JavaScript's division). The rest raw.
    [
      { inputs: { texture: cam, hue: 0.25 }, controls: { hue: 90 }, net: [{ texture: ['cam', 16, 16] }] },
      { inputs: { texture: cam, hue: Infinity }, controls: { hue: 90 } },
      { inputs: { texture: cam, hue: '0.5' }, controls: { hue: 90 } },
      { inputs: { texture: cam, hue: NaN }, controls: { hue: '180' } },
      { inputs: { texture: cam }, controls: { hue: null } },
      { inputs: { texture: cam }, controls: { hue: [45] } },
      { inputs: { texture: cam }, controls: { hue: 'x' } },
      { inputs: { texture: cam }, controls: { brightness: '0.2', contrast: [1.5], saturation: true, gamma: null } },
      { inputs: { texture: cam, gamma: 2, brightness: null }, controls: { gamma: 1, brightness: -0.1 } },
    ],
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 4, 4] }, { gfxLost: true }] },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
