/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Pixel At on
 * the scripted renderer (tests/helpers/fakeGfx.ts), its source drawn into a 1 × 1 target and read
 * back a frame later (or later still), each read's bytes scripted or the fake's noise.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

export default defineVectors({
  net: [
    // No texture (nothing, a falsy one, one that isn't a texture); then one: the first frame has
    // nothing read yet, each later one the read started the frame before. The point clamped to
    // 0–1, wired over its slider, a string read as a number, anything else its default.
    [
      { inputs: {}, controls: {} },
      { inputs: { source: 0 }, controls: {} },
      { inputs: { source: 'cam' }, controls: {} },
      { inputs: { source: cam }, controls: { x: 0.25, y: 0.75 }, net: [{ texture: ['cam', 64, 48] }, { gfxPixels: { fill: [255, 128, 0, 255] } }] },
      { inputs: { source: cam, x: -1, y: 2 }, controls: { x: 0.25 }, net: [{ gfxPixels: { fill: [10, 20, 30, 40] } }] },
      { inputs: { source: cam, x: '0.4', y: null }, controls: { y: 'x' } },
      { inputs: { source: cam, x: NaN }, controls: { x: [0.3], y: true } },
      { inputs: { source: cam }, controls: { x: Infinity, y: -0 } },
    ],
    // A slow GPU: a read two polls late holds the last colour meanwhile; no reads start while one
    // is in flight. The source gone shows nothing but keeps the colour for when it comes back.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 8, 8] }, { gfxPixels: { fill: [0, 255, 0, 255] } }] },
      { inputs: { source: cam }, controls: {}, net: [{ gfxReadLate: 2 }, { gfxPixels: { fill: [0, 0, 255, 255] } }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: {}, controls: {} },
      { inputs: { source: 'nope' }, controls: {} },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {} },
    ],
    // The fake's own bytes, read after read, and a source of another size (the read stays 1 × 1).
    [
      { inputs: { source: cam }, controls: { x: 0.1, y: 0.9 }, net: [{ texture: ['cam', 32, 32] }] },
      { inputs: { source: cam }, controls: { x: 0.1, y: 0.9 } },
      { inputs: { source: cam }, controls: { x: 0.6, y: 0.2 } },
      { inputs: { source: { $texture: 'big' } }, controls: {}, net: [{ texture: ['big', 640, 480] }] },
      { inputs: { source: { $texture: 'big' } }, controls: {} },
    ],
    // The context lost before anything was drawn: no target, so nothing is read; once back, reads go.
    [
      { inputs: { source: cam }, controls: {}, net: [{ texture: ['cam', 16, 16] }, { gfxLost: true }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: false }] },
      { inputs: { source: cam }, controls: {} },
      // Lost again: the target drawn before is still read.
      { inputs: { source: cam }, controls: {}, net: [{ gfxLost: true }] },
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
