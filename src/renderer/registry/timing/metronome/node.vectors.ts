/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    timed(80, 1 / 60, { bpm: 120 }),
    timed(40, 1 / 60, { bpm: 600, subdivision: '1/16' }),
    timed(90, 1 / 60, { bpm: 240, subdivision: '1/8', swing: 50, beatsPerBar: 3 }),
    timed(60, 1 / 30, { bpm: 300, swing: 100, subdivision: '1/2' }),
    timed(50, 1 / 30, { bpm: 200 }, (f) => ({ controls: { running: !(f < 5 || (f >= 20 && f < 30)) } })),
    timed(40, 1 / 30, { bpm: 200, running: false }, (f) => ({ inputs: { start: on([3, 4, 25])(f), stop: on([15, 30])(f) } })),
    // Frames this node didn't run on: "high last frame" no longer holds.
    timed(30, 1 / 60, { bpm: 900, subdivision: '1/4' }, (f) => ({ frame: f < 10 ? f : f * 2 })),
    timed(20, 0.05, { bpm: 2000, beatsPerBar: 2.7 }, (f) => ({ controls: { bpm: f < 10 ? 2000 : 50 } })),
    timed(10, 0.1, { subdivision: 'toString' }),
    timed(20, 0.1, { subdivision: 4, bpm: 'fast' }),
    timed(20, 0.1, { subdivision: ['1/2'], bpm: -5 }),
  ],
})
