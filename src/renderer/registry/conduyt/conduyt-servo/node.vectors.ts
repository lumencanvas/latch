/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Attached, moved on change only, clamped and rounded; new pulse limits (the old servo
    // detached first); unwired (detached on letting go), then wired again.
    story({ pin: 9 }, [
      { net: plugged(['neopixel', 'servo']) },
      {},
      { inputs: { angle: 45 } },
      { inputs: { angle: 45 } },
      { inputs: { angle: 200.6 } },
      { inputs: { angle: 12.5 }, controls: { minUs: 1000, maxUs: 2000 } },
      { inputs: { angle: 12.5 }, controls: { minUs: 1000, maxUs: 2000 } },
      { inputs: { angle: 12.5 }, controls: { minUs: 1000, maxUs: 2000 } },
      { unwired: true },
      {},
      {},
      {},
    ]),
    // Firmware without a servo module.
    story({ pin: 9 }, [{ net: plugged(['neopixel']) }, {}, {}, { inputs: { angle: 10 } }]),
  ],
})
