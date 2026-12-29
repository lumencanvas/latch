/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a generator
 * through `runImageFx`, on the scripted renderer (tests/helpers/fakeGfx.ts).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const C = { u_scale: 5, u_speed: 1, u_octaves: 4, width: 1280, height: 720 }

export default defineVectors({
  net: [
    // Its size from Width × Height (`ctx.num(…, 0) || undefined`, so 0, blanks, NaN and null fall
    // to the renderer's 512, each side on its own), rounded, at least a pixel; back to the first
    // size (a new target, not the first one again).
    [
      { inputs: {}, controls: C },
      { inputs: {}, controls: { ...C, width: 0 } },
      { inputs: {}, controls: { ...C, width: 0, height: '' } },
      { inputs: {}, controls: { ...C, width: '640', height: 10.5 } },
      { inputs: {}, controls: { ...C, width: -5, height: 0.4 } },
      { inputs: {}, controls: { ...C, width: NaN, height: null } },
      { inputs: {}, controls: C },
    ],
    // A compile failing (no `Pass n:` on a single stage), then compiling; the context lost and back.
    [
      { inputs: {}, controls: C, net: [{ gfxCompileFail: "ERROR: 0:3: 'x' : syntax error" }] },
      { inputs: {}, controls: C },
      { inputs: {}, controls: C, net: [{ gfxLost: true }] },
      { inputs: {}, controls: C, net: [{ gfxLost: false }] },
    ],
  ],
})
