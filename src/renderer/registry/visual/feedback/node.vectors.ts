/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Feedback
 * on the scripted renderer (tests/helpers/fakeGfx.ts), its last frame fed back as iChannel1.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture (nothing, a falsy one, one that isn't a texture), then one: the two targets take
    // turns, each frame reading the last; a resize drops the trail; a side of 0 is 512.
    [
      { inputs: {}, controls: {} },
      { inputs: { source: 0 }, controls: {} },
      { inputs: { source: 'cam' }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: { $texture: 'big' } }, controls: {}, net: [{ texture: ['big', 128, 96] }] },
      { inputs: { source: { $texture: 'big' } }, controls: {} },
      { inputs: { source: { $texture: 'thin' } }, controls: {}, net: [{ texture: ['thin', 0, 5] }] },
      { inputs: { source: { $texture: 'thin' } }, controls: {} },
      { inputs: {}, controls: {} },
      { inputs: { source: { $texture: 'thin' } }, controls: {} },
    ],
    // Reset: a rising edge drops the trail, held high it doesn't again; the uniforms wired over
    // their controls, a wired null falling through, a mode by name or number.
    [
      { inputs: { source: cam, reset: 0 }, controls: {}, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam, reset: 0 }, controls: { u_amount: 0.5, u_zoom: 1.1 } },
      { inputs: { source: cam, reset: 1 }, controls: {} },
      { inputs: { source: cam, reset: 1 }, controls: {} },
      { inputs: { source: cam, reset: 0 }, controls: {} },
      { inputs: { source: cam, reset: true }, controls: {} },
      { inputs: { source: cam, reset: false, u_rotate: 0.3 }, controls: { u_rotate: 0.1 } },
      { inputs: { source: cam, u_rotate: null }, controls: { u_rotate: 0.2, u_mode: 'add' } },
      { inputs: { source: cam }, controls: { u_mode: 1, u_hue: '0.25', u_offset_x: [1] } },
      { inputs: { source: cam }, controls: { u_mode: 'no such mode', u_blur: {} } },
    ],
    // The context lost: nothing comes out and nothing is kept, the targets still take turns.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 16, 16] }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: true }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: false }] },
      { inputs: { source: cam }, controls: {} },
    ],
    // A failed compile, tried again each frame; a reset that came while it failed isn't seen
    // (the trigger isn't read), so it rises when the node first gets that far.
    [
      { inputs: { source: cam, reset: 1 }, controls: {}, net: [{ texture: ['cam', 8, 8] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      { inputs: { source: cam, reset: 1 }, controls: {} },
      { inputs: { source: cam, reset: 1 }, controls: {} },
      { inputs: { source: cam, reset: 0 }, controls: {} },
    ],
  ],
})
