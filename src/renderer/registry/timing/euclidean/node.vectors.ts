/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(18, 0.1, { steps: 8, pulses: 3, rotation: 0 }, (f) => ({ inputs: { step: f } })),
    timed(18, 0.1, { steps: 13, pulses: 5, rotation: -3 }, (f) => ({ inputs: { step: f - 4 } })),
    timed(10, 0.1, { steps: 2 }, (f) => ({ inputs: { step: Math.floor(f / 2) } })),
    timed(8, 0.1, { steps: 4, pulses: 4, rotation: 70 }, (f) => ({ inputs: { step: [0, 0, 1, 1e20, -1e20, 2.9, '3', 'x'][f] } })),
    timed(6, 0.1, { steps: '8', pulses: NaN, rotation: 2.5 }, (f) => ({ inputs: { step: f } })),
    // A number that isn't finite gives the fallback unclamped: 3 pulses of 2 steps.
    timed(4, 0.1, { steps: 2, pulses: Infinity }, (f) => ({ inputs: { step: f } })),
    timed(6, 0.1, { steps: 100, pulses: -2, rotation: -0 }, (f) => ({ inputs: { step: f * 7 } })),
  ],
})
