/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Blob
 * Track over a story texture. Its 80-wide analysis canvas is read back as noise
 * (tests/helpers/fakeCanvas.ts), which both sides make alike, so the grid, the blobs, their ids
 * and the drawing over them are checked exactly; what a real picture reads back as is the
 * renderer's, checked against Chrome elsewhere. The canvas calls are logged at each read and
 * upload.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // Motion against a running background, five frames, at three sensitivities; no source (the
    // canvas untouched, the defaults out).
    [
      { inputs: {}, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: { sensitivity: 0 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      { inputs: { source: cam, sensitivity: 0.3 }, controls: {} },
    ],
    // Bright and dark areas, then back to motion (its background starts again); every box style
    // and line kind; ids and coordinates, ids only, no labels; then no source.
    [
      { inputs: { source: cam }, controls: { mode: 'bright', sensitivity: 0.9 }, net: [{ texture: ['cam', 320, 240] }] },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0.9, style: 'corners', links: 'chain' } },
      { inputs: { source: cam }, controls: { mode: 'bright', sensitivity: 1, style: 'invert', links: 'all', labels: 'id' } },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 1, style: 'fill', links: 'none', labels: 'none' } },
      { inputs: { source: cam }, controls: { mode: 'motion', style: 'outline', links: 'nearest', labels: 'coords' } },
      { inputs: { source: cam }, controls: { mode: 'motion' } },
      // The source gone, or not a picture: the last texture stays out, the rest at rest.
      { inputs: {}, controls: {} },
      { inputs: { source: 3 }, controls: {} },
    ],
    // Few and large: at most three blobs, at least 40 cells; the video hidden; a colour and a
    // wide line; a tall source (the grid grows to keep its shape) and a wide one (8 rows at
    // least), each resize starting the background again.
    [
      { inputs: { source: cam }, controls: { mode: 'bright', sensitivity: 1, maxBlobs: 3, minSize: 40 }, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam }, controls: { mode: 'bright', sensitivity: 1, maxBlobs: 0.4, minSize: 0, showSource: false, color: '#ff3300', lineWidth: 3 } },
      { inputs: { source: cam }, controls: { maxBlobs: 100, minSize: 1 }, net: [{ texture: ['cam', 240, 640] }] },
      { inputs: { source: cam }, controls: { maxBlobs: 100, minSize: 1 } },
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 2000, 100] }] },
      { inputs: { source: cam }, controls: {} },
    ],
    // Ids carry over from frame to frame to the nearest blob within reach, and new ones count on;
    // the trigger fires on a new id or on going from none to some.
    [
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0.5, minSize: 3 }, net: [{ texture: ['cam', 160, 120] }] },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0.5, minSize: 3 } },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0, minSize: 3 } },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0.5, minSize: 3 } },
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 0.5, minSize: 3 } },
      // Motion at full sensitivity: one blob over the whole frame, kept, so the trigger stays off.
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      // A frame of dark areas drops the background, so motion starts over (nothing moving yet).
      { inputs: { source: cam }, controls: { mode: 'dark', sensitivity: 1 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
      { inputs: { source: cam }, controls: { sensitivity: 1 } },
    ],
  ],
})
