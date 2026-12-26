/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the paths
 * of `runImageFx` (registry/visual/shared.ts) through a multipass effect, on the scripted renderer
 * (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

const C = { u_threshold: 0.6, u_radius: 8, u_intensity: 1.2 }
const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No source (nothing, then a falsy one: no error), a texture (three half-size passes, then the
    // full one; each reads the last as iChannel0, the source as iChannel1), the same again (no new
    // compile, the same targets), a resize (rounding half up: new targets), a texture with no size
    // (512²), one so small a pass rounds to a pixel, sources that aren't textures (an error), and
    // back.
    [
      { inputs: {}, controls: C },
      { inputs: { source: 0 }, controls: C },
      { inputs: { source: cam }, controls: C, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam }, controls: C },
      { inputs: { source: { $texture: 'odd' } }, controls: C, net: [{ texture: ['odd', 641, 481] }] },
      { inputs: { source: { $texture: 'none' } }, controls: C, net: [{ texture: ['none', 0, 0] }] },
      { inputs: { source: { $texture: 'dot' } }, controls: C, net: [{ texture: ['dot', 1, 3] }] },
      { inputs: { source: 5 }, controls: C },
      { inputs: { source: 'cam' }, controls: C },
      { inputs: { source: {} }, controls: C },
      { inputs: { source: [cam] }, controls: C },
      { inputs: { source: cam }, controls: C },
    ],
    // Uniforms: a wired value over the control, a wired null falling through to it, and each
    // control coerced (`Number(x) || 0`): text, blank, null (the default), NaN, Infinity, true, an
    // array.
    ((): Step[] => {
      const at = (controls: Record<string, unknown>, inputs: Record<string, unknown> = {}): Step => ({
        inputs: { source: cam, ...inputs },
        controls: { ...C, ...controls },
      })
      return [
        { ...at({}), net: [{ texture: ['cam', 320, 200] }] },
        at({}, { u_intensity: 2 }),
        at({ u_intensity: 3 }, { u_intensity: null }),
        at({ u_radius: '12' }),
        at({ u_radius: '' }),
        at({ u_radius: null, u_threshold: undefined }),
        at({ u_radius: NaN }),
        at({ u_radius: Infinity, u_threshold: -Infinity }),
        at({ u_radius: true }),
        at({ u_radius: [3] }),
        at({ u_radius: ' 0x10 ' }, { u_threshold: '1e-1' }),
      ]
    })(),
    // The renderer: a compile failing (the first pass: `Pass 1: …`, and the next frame compiles
    // again), then the context lost (no texture, no error) and back.
    [
      { inputs: { source: cam }, controls: C, net: [{ texture: ['cam', 64, 64] }, { gfxCompileFail: "ERROR: 0:12: 'u_nope' : undeclared identifier" }] },
      { inputs: { source: cam }, controls: C },
      { inputs: { source: cam }, controls: C, net: [{ gfxLost: true }] },
      { inputs: { source: cam }, controls: C },
      { inputs: { source: cam }, controls: C, net: [{ gfxLost: false }] },
    ],
  ],
})
