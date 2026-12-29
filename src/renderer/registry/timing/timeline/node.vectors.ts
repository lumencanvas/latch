/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(40, 0.25, { duration: 4, loop: true }),
    timed(30, 0.25, { duration: 3, loop: false, speed: 1.5 }, (f) => ({ inputs: { play: on([20])(f) } })),
    timed(30, 0.2, { duration: 2, loop: false, speed: -1 }, (f) => ({ inputs: { play: on([15])(f), restart: on([25])(f) } })),
    timed(20, 0.2, { autoPlay: false }, (f) => ({ inputs: { play: on([3])(f), stop: on([8])(f), time: f > 12 ? f - 14 : undefined } })),
    timed(10, 0.5, { duration: 0, curve1: [[0.5, 0.5], [0.2, 2], ['x', 1], [1, 0], 5], curve2: 'line', min3: -2, max3: 2, curve4: [[0, 0]] }),
    timed(12, 0.5, { duration: 5 }, (f) => ({ controls: { duration: f < 6 ? 5 : 1 } })),
  ],
})
