/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): lists of
 * points growing and shrinking (a new buffer each size), the same list again, empty, and GPU
 * Particles' buffers (x, y, z, w each), repeated at one version and changed at the next, and a
 * new buffer at the version already shown.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const buffer = (data: number[], version: number, stride = 4) => ({
  data: new Float32Array(data),
  stride,
  count: Math.floor(data.length / stride),
  version,
})
const same = buffer([0, 1, 2, 1, -1, 0.5, 3, 1], 3)

export default defineVectors({
  sequences: [
    [
      { inputs: { points: [[0, 0, 0], [1, 2, 3]] }, controls: {} },
      { inputs: { points: [[0, 0, 0], [1, 2, 3]] }, controls: { glow: false } },
      { inputs: { points: [0, 1, 2, 3, 4, 5, 6, 7, 8] }, controls: { glow: false, size: 0.2 } },
      { inputs: { points: [{ x: 1, y: 1 }, 'x', [2, 2, 2]], size: 0.5 }, controls: { color: 'tomato' } },
      { inputs: { points: [] }, controls: { opacity: 0.3, scaleWithDistance: false } },
      { inputs: { points: '1, 2, 3; 4, 5, 6' }, controls: {} },
      { inputs: { points: [[9, 9, 9]] }, controls: { glow: true } },
    ],
    [
      { inputs: { positions: same }, controls: {} },
      { inputs: { positions: same }, controls: {} },
      { inputs: { positions: buffer([0, 1, 2, 1, -1, 0.5, 3, 1], 4) }, controls: {} },
      { inputs: { positions: buffer([5, 5, 5, 1], 5) }, controls: {} },
      { inputs: { positions: buffer([5, 5, 5], 6, 3), points: [[1, 1, 1]] }, controls: {} },
      { inputs: { positions: null, points: [[1, 1, 1], [2, 2, 2]] }, controls: {} },
      // Another buffer at the version already shown: copied, as a buffer that isn't the last one.
      { inputs: { positions: buffer([1, 1, 1, 1, 2, 2, 2, 1], 0) }, controls: {} },
      { inputs: { positions: buffer([7, 7, 7, 1, 8, 8, 8, 1], 0) }, controls: {} },
    ],
  ],
})
