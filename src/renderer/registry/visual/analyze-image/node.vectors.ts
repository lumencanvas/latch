/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Analyze
 * Image on the scripted renderer (tests/helpers/fakeGfx.ts), its source shrunk into a 64 × 64
 * target and read back a frame later, each read's bytes scripted or the fake's noise.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const black: [number, number, number, number] = [0, 0, 0, 255]

export default defineVectors({
  net: [
    // No texture, then one: nothing read the first frame (the defaults), then a dark picture with
    // a bright patch of two cells (its middle is the brightest point), then one flat colour (every
    // cell as bright: the middle of the picture).
    [
      { inputs: {}, controls: {} },
      { inputs: { source: 0 }, controls: {} },
      { inputs: { source: 'cam' }, controls: {} },
      {
        inputs: { source: cam }, controls: {},
        net: [{ texture: ['cam', 640, 480] }, { gfxPixels: { fill: black, spots: [[10, 20, 250, 250, 250, 255], [11, 20, 255, 255, 255, 255]] } }],
      },
      { inputs: { source: cam }, controls: {}, net: [{ gfxPixels: { fill: [51, 102, 153, 255] } }] },
      // Cells within 2% of the brightest count: 255 and 251 do (luma 1 and ~0.984), 249 doesn't.
      {
        inputs: { source: cam }, controls: {},
        net: [{ gfxPixels: { fill: black, spots: [[0, 0, 255, 255, 255, 255], [63, 63, 251, 251, 251, 255], [32, 5, 249, 249, 249, 255]] } }],
      },
      // Each cell's brightness is kept as a 32-bit float: (25, 226, 149) is within 2% of
      // (200, 180, 160) only once both are rounded so.
      {
        inputs: { source: cam }, controls: {},
        net: [{ gfxPixels: { fill: black, spots: [[5, 5, 200, 180, 160, 255], [60, 40, 25, 226, 149, 255]] } }],
      },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
    ],
    // A slow GPU holds the last summary; the source gone shows the defaults, the summary kept.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 8, 8] }, { gfxPixels: { fill: [200, 10, 10, 255] } }] },
      { inputs: { source: cam }, controls: {}, net: [{ gfxReadLate: 1 }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: {}, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
    ],
    // A failed compile: its error, tried again each frame, nothing read.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 8, 8] }, { gfxCompileFail: 'ERROR: 0:1: boom' }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
    ],
  ],
})
