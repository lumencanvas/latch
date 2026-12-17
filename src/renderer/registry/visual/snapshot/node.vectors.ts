/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a texture
 * latched at a trigger's rising edge, or every frame; mirrored; held while nothing is captured.
 * The canvas calls are logged at each read and upload (tests/helpers/fakeCanvas.ts), and the
 * picture read back is noise named by its read (`image-data#<n>`).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const big = { $texture: 'big' }

export default defineVectors({
  net: [
    // Rising edges only (held high captures once); continuous captures every frame; mirrored;
    // unwired, the last capture is held; Stop starts over (a new canvas and texture).
    [
      { inputs: { source: cam, trigger: false }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam, trigger: true }, controls: {} },
      { inputs: { source: cam, trigger: true }, controls: {} },
      { inputs: { source: cam, trigger: false }, controls: {} },
      { inputs: { source: cam, trigger: 1 }, controls: { mirror: true } },
      { inputs: { source: cam, trigger: 1 }, controls: { continuous: true, mirror: true } },
      { inputs: { source: cam }, controls: { continuous: 'yes' } },
      { inputs: {}, controls: { continuous: true } },
      { inputs: { trigger: true }, controls: {} },
      { inputs: { source: cam, trigger: false }, controls: { continuous: 0, mirror: 0 } },
      { inputs: { source: cam, trigger: true }, controls: {}, stop: true },
      { inputs: { source: cam, trigger: true }, controls: {} },
    ],
    // What counts as high: a positive number, a non-empty string, true; not 0, -1, '', null or an
    // object. Each high after a low captures.
    [
      { inputs: { source: cam, trigger: 0.5 }, controls: {}, net: [{ texture: ['cam', 320, 180] }] },
      { inputs: { source: cam, trigger: 0 }, controls: {} },
      { inputs: { source: cam, trigger: 'x' }, controls: {} },
      { inputs: { source: cam, trigger: '' }, controls: {} },
      { inputs: { source: cam, trigger: -1 }, controls: {} },
      { inputs: { source: cam, trigger: { a: 1 } }, controls: {} },
      { inputs: { source: cam, trigger: null }, controls: {} },
      { inputs: { source: cam, trigger: true }, controls: {} },
    ],
    // A source that isn't a texture: drawn as given, 512 a side; an object's own image size
    // (width, else videoWidth); a texture too big to read back fails the frame.
    [
      { inputs: { source: 5, trigger: true }, controls: {}, net: [{ texture: ['big', 5000, 4000] }] },
      { inputs: { source: { image: { width: 30, videoWidth: 7, height: 0, videoHeight: 9 } }, trigger: false }, controls: {} },
      { inputs: { source: { image: { width: 30, videoWidth: 7, height: 0, videoHeight: 9 } }, trigger: true }, controls: {} },
      { inputs: { source: 0, trigger: false }, controls: { continuous: true } },
      { inputs: { source: big, trigger: false }, controls: { continuous: true } },
    ],
  ],
})
