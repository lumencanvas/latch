/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Blur on the
 * shared `_blur` effect material (tests/helpers/fakeGfx.ts logs it as WebGL takes it).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture (nothing, a falsy one, one that isn't a texture), then one: H into `${id}_h`, V
    // into the node's own target, `passes` times; the same again; a resize; a texture with a side
    // of 0 (its size is 512 one way, and the render falls back to 512²).
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: 0 }, controls: {} },
      { inputs: { texture: 5 }, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { texture: cam }, controls: { radius: 5, passes: 2 } },
      { inputs: { texture: { $texture: 'small' } }, controls: { radius: 5, passes: 1 }, net: [{ texture: ['small', 33, 17] }] },
      { inputs: { texture: { $texture: 'thin' } }, controls: { radius: 5, passes: 1 }, net: [{ texture: ['thin', 0, 5] }] },
      { inputs: { texture: cam }, controls: { radius: 5, passes: 1 } },
    ],
    // Passes: Number(x ?? 2), not finite → 2, rounded half up, held to 1..10. Radius raw (a string,
    // an array, an object: WebGL's ToNumber), wired over the control, a wired null falling through.
    [
      { inputs: { texture: cam }, controls: { passes: '3' }, net: [{ texture: ['cam', 16, 8] }] },
      { inputs: { texture: cam }, controls: { passes: 0 } },
      { inputs: { texture: cam }, controls: { passes: 11 } },
      { inputs: { texture: cam }, controls: { passes: -2 } },
      { inputs: { texture: cam }, controls: { passes: 2.5 } },
      { inputs: { texture: cam }, controls: { passes: NaN } },
      { inputs: { texture: cam }, controls: { passes: null } },
      { inputs: { texture: cam }, controls: { passes: 'abc' } },
      { inputs: { texture: cam }, controls: { passes: true } },
      { inputs: { texture: cam }, controls: { passes: 1, radius: '7' } },
      { inputs: { texture: cam }, controls: { passes: 1, radius: [3] } },
      { inputs: { texture: cam }, controls: { passes: 1, radius: {} } },
      { inputs: { texture: cam, radius: 9 }, controls: { passes: 1, radius: 2 } },
      { inputs: { texture: cam, radius: null }, controls: { passes: 1, radius: 2 } },
      { inputs: { texture: cam }, controls: { passes: 1, radius: null } },
    ],
    // The material failing to compile (and compiling the next frame), then the context lost: the
    // first H pass gives nothing, so nothing comes out.
    [
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 64, 64] }, { gfxCompileFail: 'ERROR: blur' }] },
      { inputs: { texture: cam }, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { texture: cam }, controls: {}, net: [{ gfxLost: false }] },
    ],
  ],
})
