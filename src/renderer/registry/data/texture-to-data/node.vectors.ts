/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a texture
 * read back at a trigger's rising edge, or every frame, as `ImageData` or a PNG's data URL. The
 * texture is rendered into the module's one canvas (tests/helpers/fakeCanvas.ts's tag path): its
 * `ImageData` is the tag naming the texture (`image-data-of#texture#<name>`), with no read; a data
 * URL is a read of the texture drawn over the canvas, which logs what was done to the canvas since
 * its last read and is named by it (`canvas-read-<n>`), since the PNG's bytes aren't the contract.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const big = { $texture: 'big' }
const odd = { $texture: 'odd' }

export default defineVectors({
  // The grid goes on after a throw (stories end at one): a source that isn't a texture sizes the
  // module's canvas from its own `image` (width, else videoWidth) before three throws, and the
  // next data URL's read logs those sizes with its own.
  sequences: [
    [
      { inputs: { texture: { image: { width: 30, videoWidth: 7, height: 0, videoHeight: 9 } }, trigger: true }, controls: { format: 'base64' } },
      { inputs: { texture: { $texture: 'grid' }, trigger: true }, controls: { format: 'base64' } },
    ],
  ],
  net: [
    // Rising edges only; nothing remembered before the first capture, so a trigger held high
    // from the start captures once, then waits for a low. Continuous reads every frame. The
    // formats: ImageData; base64 and blob (and anything else) a data URL, read after the
    // ImageData. Unwired, the outputs are cleared but the capture is kept; Stop forgets it (a low
    // after Stop outputs nothing), and its trigger level with it (a high after Stop captures).
    [
      { inputs: { texture: cam, trigger: true }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { texture: cam, trigger: true }, controls: {} },
      { inputs: { texture: cam, trigger: false }, controls: {} },
      { inputs: { texture: cam, trigger: 1 }, controls: { format: 'base64' } },
      { inputs: { texture: cam, trigger: 1 }, controls: { format: 'blob', continuous: true } },
      { inputs: { texture: cam }, controls: { format: 'png?', continuous: 'yes' } },
      { inputs: { texture: cam }, controls: { format: null, continuous: 0 } },
      { inputs: {}, controls: { continuous: true } },
      { inputs: { texture: cam, trigger: 0 }, controls: {} },
      { inputs: { texture: cam, trigger: 'go' }, controls: { format: 'imageData' } },
      { inputs: { texture: cam, trigger: 0 }, controls: {}, stop: true },
      { inputs: { texture: cam, trigger: 'go' }, controls: {} },
      { inputs: { texture: cam, trigger: 'go' }, controls: {}, stop: true },
    ],
    // What counts as high: a positive number, a non-empty string, true; not 0, -1, '', null or an
    // object. Before any capture a low isn't remembered, so the first high after it captures.
    [
      { inputs: { texture: cam, trigger: 0 }, controls: {}, net: [{ texture: ['cam', 320, 180] }] },
      { inputs: { texture: cam, trigger: 0.5 }, controls: {} },
      { inputs: { texture: cam, trigger: '' }, controls: {} },
      { inputs: { texture: cam, trigger: 'x' }, controls: {} },
      { inputs: { texture: cam, trigger: -1 }, controls: {} },
      { inputs: { texture: cam, trigger: { a: 1 } }, controls: {} },
      { inputs: { texture: cam, trigger: null }, controls: {} },
      { inputs: { texture: cam, trigger: true }, controls: { format: 'base64' } },
    ],
    // A texture with no size: 512 a side; a small one at its own. One too big to read back fails
    // the frame (and a story ends at a throw).
    [
      { inputs: { texture: odd, trigger: true }, controls: {}, net: [{ texture: ['odd', 0, 0] }, { texture: ['big', 20000, 16000] }] },
      { inputs: { texture: cam, trigger: false }, controls: { continuous: true }, net: [{ texture: ['cam', 2, 3] }] },
      { inputs: { texture: big, trigger: false }, controls: { continuous: true } },
    ],
    // A camera's texture: its <video>'s width and height are 0, so its picture's size is
    // videoWidth × videoHeight.
    [
      { inputs: { texture: { $texture: 'webcam' }, trigger: true }, controls: {}, net: [{ texture: ['webcam', 640, 480, 'video'] }] },
      { inputs: { texture: { $texture: 'webcam' }, trigger: false }, controls: { format: 'base64', continuous: true } },
    ],
    // A source that isn't a texture fails as three does, its canvas sizes set.
    [{ inputs: { texture: 5, trigger: true }, controls: {} }],
  ],
})
