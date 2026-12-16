/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Tracking
 * Overlay's canvas calls, which the recorders log at each upload (tests/helpers/fakeCanvas.ts,
 * `gfxCanvas`), over hands, a pose, a face mesh and plain points, in each style.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }

/** `n` points spread over the box (x0, y0)–(x1, y1), each with a z. */
const spread = (n: number, x0: number, y0: number, x1: number, y1: number) =>
  Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * ((i * 7) % n)) / n, y: y0 + ((y1 - y0) * ((i * 3) % n)) / n, z: -i / 100 }))

/** A hand: 21 points, its index tip (8) at `tipY` when given. */
const hand = (x0: number, y0: number, x1: number, y1: number, tipY?: number) =>
  spread(21, x0, y0, x1, y1).map((p, i) => (i === 8 && tipY !== undefined ? { ...p, y: tipY } : p))
const pose = spread(33, 0.3, 0.1, 0.7, 0.95)
const face = spread(478, 0.35, 0.2, 0.65, 0.6)
const points = spread(5, 0.1, 0.1, 0.9, 0.9)
const left = hand(0.1, 0.2, 0.4, 0.6, 0.31)
const right = hand(0.6, 0.3, 0.9, 0.8)

export default defineVectors({
  net: [
    // Nothing tracked, then a hand in each style; no source (black, the canvas at 640 × 480).
    [
      { inputs: {}, controls: {}, net: [{ texture: ['cam', 1280, 720] }] },
      { inputs: { source: cam, landmarks: left }, controls: {} },
      { inputs: { source: cam, landmarks: left }, controls: { style: 'neon' } },
      { inputs: { source: cam, landmarks: left }, controls: { style: 'dots' } },
      { inputs: { source: cam, landmarks: left }, controls: { style: 'other' } },
      { inputs: { landmarks: left }, controls: {} },
    ],
    // A pose, a face mesh (every sixth point), plain points; the box and coordinates off and on.
    [
      { inputs: { source: cam, landmarks: pose }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam, landmarks: face }, controls: { style: 'neon' } },
      { inputs: { source: cam, landmarks: points }, controls: { style: 'dots' } },
      { inputs: { source: cam, landmarks: left }, controls: { showBox: false, showCoords: false } },
      { inputs: { source: cam, landmarks: left }, controls: { showBox: true, showCoords: false, lineWidth: 0 } },
      { inputs: { source: cam, landmarks: pose }, controls: { showBox: false, lineWidth: 4 } },
    ],
    // Two hands as a list of lists, as All Hands objects, and on the second input with a pose:
    // the web joins every fingertip; off.
    [
      { inputs: { source: cam, landmarks: [left, right] }, controls: {}, net: [{ texture: ['cam', 320, 240] }] },
      { inputs: { source: cam, landmarks: [{ landmarks: left }, { landmarks: right }, { nope: 1 }] }, controls: {} },
      { inputs: { source: cam, landmarks: pose, landmarks2: [right, left] }, controls: { web: false } },
      { inputs: { source: cam, landmarks: [[], 'x', null, left] }, controls: { web: true } },
      { inputs: { source: cam, landmarks: { x: 1, y: 2 } }, controls: {} },
      // An inner list whose first entry isn't a point is skipped.
      { inputs: { source: cam, landmarks: [[1, 2, 3], left] }, controls: {} },
    ],
    // Only a list's first entry is checked: a falsy one is skipped by the bones but still a joint
    // (its coordinates NaN), and anything else goes through the arithmetic as it is.
    [
      { inputs: { source: cam, landmarks: left.map((p, i) => (i === 1 ? 0 : p)) }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam, landmarks: left.map((p, i) => (i === 5 ? '' : i === 6 ? { x: '0.5', y: '0.25' } : p)) }, controls: { style: 'dots' } },
      { inputs: { source: cam, landmarks: pose.map((p, i) => (i === 11 ? false : p)) }, controls: {} },
    ],
    // Guide strings: one, several with the index tip near one, the tip outside, a range upside
    // down, more than 48; the dim over the video.
    [
      { inputs: { source: cam, landmarks: left }, controls: { strings: 1 }, net: [{ texture: ['cam', 640, 360] }] },
      { inputs: { source: cam, landmarks: left }, controls: { strings: 5, stringsTop: 0.1, stringsBottom: 0.9 } },
      { inputs: { source: cam, landmarks: hand(0.1, 0.2, 0.4, 0.6, 0.97) }, controls: { strings: 5 } },
      { inputs: { source: cam, landmarks: left }, controls: { strings: 4, stringsTop: 0.9, stringsBottom: 0.1 } },
      { inputs: { source: cam, landmarks: pose }, controls: { strings: 60, dim: 0 } },
      { inputs: { source: cam, landmarks: left }, controls: { strings: 2.4, dim: 1 } },
      { inputs: { source: cam, landmarks: left }, controls: { strings: -3, dim: 1.5 } },
      { inputs: { source: cam, landmarks: left }, controls: { dim: -0.5 } },
    ],
    // The label and the note: shown beside the first box, at the corner without one, the note only
    // with something tracked and a finite number; colours.
    [
      { inputs: { source: cam, landmarks: left, note: 60, label: 'PLAY' }, controls: {}, net: [{ texture: ['cam', 640, 480] }] },
      { inputs: { source: cam, landmarks: right, note: 61.6 }, controls: { style: 'neon', color: '#ff00ff', accent: '#ffff00' } },
      { inputs: { source: cam, landmarks: hand(0.85, 0.1, 0.99, 0.3), note: -13 }, controls: {} },
      { inputs: { source: cam, note: 60, label: 'no hands' }, controls: {} },
      { inputs: { source: cam, landmarks: left, note: NaN, label: '' }, controls: {} },
      { inputs: { source: cam, landmarks: left, note: '60' }, controls: { showBox: false } },
      { inputs: { source: cam, landmarks: points, label: 'points' }, controls: {} },
      // Two boxes: the label goes beside the first.
      { inputs: { source: cam, landmarks: [right, left], label: 'TWO' }, controls: {} },
    ],
  ],
})
