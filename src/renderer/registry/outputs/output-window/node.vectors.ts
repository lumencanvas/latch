/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Output
 * Window on the fake host. Each frame hands its surface what it shows and asks whether its window
 * is open; opening and closing are its buttons, which these don't press (the window's state is
 * scripted instead).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // Nothing, then a texture; a falsy value and things that aren't textures clear the surface.
    // The window opens, and the controls don't change what a frame does.
    [
      { inputs: {}, controls: {} },
      { inputs: { texture: cam }, controls: {}, net: [{ texture: ['cam', 64, 48] }] },
      { inputs: { texture: cam }, controls: { display: 'other', fullscreen: false, keepAwake: false }, net: [{ outputWindowOpen: true }] },
      { inputs: { texture: 0 }, controls: {} },
      { inputs: { texture: 'cam' }, controls: {} },
      { inputs: { texture: [1, 2] }, controls: {}, net: [{ outputWindowOpen: false }] },
      { inputs: { texture: { $texture: 'other' } }, controls: {}, net: [{ texture: ['other', 8, 8] }] },
    ],
  ],
})
