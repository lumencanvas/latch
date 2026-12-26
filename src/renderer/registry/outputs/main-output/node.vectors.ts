/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Main
 * Output hands its texture to the output surface (a blit on the fake renderer,
 * tests/helpers/fakeGfx.ts) and to `_input_texture`, and holds the screen awake while Keep
 * Screen Awake is on (released when it goes off, and on Stop).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 320, 180] }] },
      { inputs: { texture: cam }, controls: {} },
      { inputs: { texture: null }, controls: {} },
      { inputs: { texture: null }, controls: {} },
      { inputs: { texture: cam }, controls: {} },
    ],
    // Anything but a texture: falsy values take the no-input path, the rest the unknown-type
    // one; both clear the surface.
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 8, 8] }] },
      { inputs: { texture: 0 }, controls: {} },
      { inputs: { texture: cam }, controls: {} },
      { inputs: { texture: 'cam' }, controls: {} },
      { inputs: { texture: { width: 4 } }, controls: {} },
      { inputs: { texture: [cam] }, controls: {} },
      { inputs: { texture: true }, controls: {} },
      { inputs: { texture: undefined }, controls: {} },
    ],
    // Keep Screen Awake: one hold while it's on, whatever its value's type (`ctx.bool`).
    [
      { inputs: {}, controls: { keepAwake: true } },
      { inputs: {}, controls: { keepAwake: true } },
      { inputs: {}, controls: { keepAwake: false } },
      { inputs: {}, controls: { keepAwake: 'yes' } },
      { inputs: {}, controls: { keepAwake: 0 } },
      { inputs: {}, controls: { keepAwake: 1 } },
      { inputs: {}, controls: { keepAwake: 'false' } },
      { inputs: {}, controls: { keepAwake: null } },
      { inputs: {}, controls: { keepAwake: true } },
    ],
    // The renderer lost: the blit fails, the texture still passes on.
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 16, 9] }] },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { texture: null }, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
