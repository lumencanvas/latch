/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // One light kept across frames: its cone (the angle coerced, NaN too), target and shadow
    // switch changed, its colour wired, then a control again.
    [
      { inputs: {}, controls: { angle: 30, targetX: 0 } },
      { inputs: {}, controls: { angle: '45', targetX: 2, targetY: -1, targetZ: 3 } },
      { inputs: { color: [1, 0.5, 0], intensity: 3 }, controls: { angle: NaN, castShadow: false } },
      { inputs: { color: '#00ff88', posY: 9 }, controls: { angle: 90, penumbra: 0.6, decay: 1, distance: 12 } },
      { inputs: {}, controls: { color: '#ff0000', angle: 1, targetX: '4' } },
    ],
  ],
})
