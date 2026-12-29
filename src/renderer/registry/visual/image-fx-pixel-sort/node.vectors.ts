/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Pixel Sort
 * on the scripted renderer (tests/helpers/fakeGfx.ts), each step a render into one of two
 * alternating targets reading the last.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture (nothing, a falsy one, one that isn't a texture), then one; the steps clamped to
    // 1–96 and rounded, a string read as a number, and the resolution (half unless full or quarter).
    [
      { inputs: {}, controls: { steps: 2 } },
      { inputs: { source: 0 }, controls: { steps: 2 } },
      { inputs: { source: 'cam' }, controls: { steps: 2 } },
      { inputs: { source: cam }, controls: { steps: 3 }, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: { steps: 0, resolution: 'full' } },
      { inputs: { source: cam, steps: '2.5' }, controls: { steps: 9, resolution: 'quarter' } },
      { inputs: { source: cam }, controls: { steps: 500, resolution: 'nope' } },
      { inputs: { source: cam }, controls: { steps: -3, resolution: 7 } },
      { inputs: { source: cam }, controls: { steps: 'x' } },
      { inputs: { source: { $texture: 'tiny' } }, controls: { steps: 1, resolution: 'quarter' }, net: [{ texture: ['tiny', 1, 3] }] },
      { inputs: { source: { $texture: 'zero' } }, controls: { steps: 1 }, net: [{ texture: ['zero', 0, 0] }] },
    ],
    // Accumulate sorts the last result further; a reset edge, a resize or Live starts from the
    // source again. The preset's uniforms wired over their controls; its own u_parity (hidden)
    // goes at its default, each step's after it.
    [
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { steps: 3, mode: 'accumulate' } },
      { inputs: { source: cam, reset: 1 }, controls: { steps: 2, mode: 'accumulate' } },
      { inputs: { source: cam, reset: 1 }, controls: { steps: 2, mode: 'accumulate' } },
      { inputs: { source: cam, reset: 0 }, controls: { steps: 2, mode: 'accumulate', resolution: 'full' } },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate', resolution: 'full' } },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'live', resolution: 'full' } },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate', resolution: 'full' } },
      { inputs: { source: cam, u_low: 0.1, u_high: null }, controls: { steps: 1, u_low: 0.3, u_high: 0.6, u_direction: 'vertical', u_reverse: true } },
      { inputs: { source: cam }, controls: { steps: 1, mode: 7, u_low: '0.2', u_direction: 1, u_reverse: 'yes' } },
    ],
    // The context lost: a step that draws nothing hands the next one nothing, and nothing is kept.
    [
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' }, net: [{ texture: ['cam', 16, 16] }] },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' }, net: [{ gfxLost: true }] },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' } },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' }, net: [{ gfxLost: false }] },
      { inputs: { source: cam }, controls: { steps: 2, mode: 'accumulate' } },
    ],
    // A failed compile, tried again each frame; the reset isn't read until it compiles.
    [
      { inputs: { source: cam, reset: 1 }, controls: { steps: 1 }, net: [{ texture: ['cam', 8, 8] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      { inputs: { source: cam, reset: 1 }, controls: { steps: 1, mode: 'accumulate' } },
      { inputs: { source: cam, reset: 0 }, controls: { steps: 1, mode: 'accumulate' } },
    ],
  ],
})
