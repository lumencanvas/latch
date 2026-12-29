/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). Here, as
 * on a machine without WebGPU, the presets run on the CPU: each build lands the frame after it
 * starts ("Starting…" meanwhile), then steps. Small counts, so the positions are written out;
 * the grid's own cases (50,000 asked for, 20,000 run) are hashed.
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'

const reset = on([5])

export default defineVectors({
  sequences: [
    // Each preset a few steps, at a count small enough to see every number.
    timed(4, 1 / 60, { kernel: 'swirl', count: 6, seed: 3 }),
    timed(4, 1 / 60, { kernel: 'fountain', count: 5, seed: 2, a: 0.2, b: 0.9 }),
    timed(4, 1 / 60, { kernel: 'orbit', count: 4, seed: 9, speed: 2 }),
    // A–D wired over the controls (a non-number falls back to the control), Reset, a count change
    // mid-run (a rebuild: the old system steps on while it starts), and a custom kernel (needs WebGPU).
    timed(9, 1 / 30, { kernel: 'swirl', count: 3 }, (f) => ({
      inputs: { a: f === 2 ? 'x' : f / 4, b: 0.3, reset: reset(f) },
      controls: f >= 7 ? { count: 5 } : {},
    })),
    timed(4, 0.2, { kernel: 'fountain', count: 7 }, (f) => ({ controls: f >= 2 ? { kernel: 'custom' } : {} })),
    // A long frame (dt held to 0.05) and no time at all.
    [
      { inputs: {}, controls: { kernel: 'orbit', count: 2 }, dt: 0.5 },
      { inputs: {}, controls: { kernel: 'orbit', count: 2 }, dt: 0.5 },
      { inputs: {}, controls: { kernel: 'orbit', count: 2 }, dt: 0 },
      { inputs: {}, controls: { kernel: 'orbit', count: 2 }, dt: -1 },
    ],
  ],
})
