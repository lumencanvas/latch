/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

const targets = [[0, 0, 0], { x: 2, y: 0, z: 0, s: 2 }, [0, 3, 0, 0.5]]

export default defineVectors({
  sequences: [
    // A player moving through the targets: hits on arriving, a cooldown between them.
    timed(20, 0.1, { radius: 0.4, targetSize: 0.8, cooldown: 0.25 }, (f) => ({ inputs: { positions: targets, x: (f % 10) * 0.3, y: f >= 10 ? 3 : 0 } })),
    timed(8, 0.5, { cooldown: -1 }, (f) => ({ inputs: { positions: f % 2 ? [] : targets, x: 0, z: f * 0.1 } })),
  ],
})
