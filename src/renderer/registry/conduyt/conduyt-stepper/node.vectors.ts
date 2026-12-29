/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { i32le, plugged, story } from '../../../../../tests/helpers/conduytStories'

/** Firmware 1.0's "arrived" event: module 0, code 1, the position. */
const arrived = (at: number) => ({ conduytPush: [0xc0, 0, 0x01, ...i32le(at)] })

export default defineVectors({
  net: [
    // Configured; moved to a position, arriving; in turns; a stop (on its rising edge) while
    // moving; a new target after; unwired while moving (stopped on letting go).
    story({ position: 0 }, [
      { net: plugged(['stepper']) },
      {},
      {},
      { controls: { position: 400, speed: 800.6 } },
      { controls: { position: 400, speed: 800.6 } },
      { controls: { position: 400, speed: 800.6 }, net: [arrived(400)] },
      { controls: { position: 400, speed: 800.6 } },
      { controls: { position: 1.5, units: 'turns' } },
      { controls: { position: 1.5, units: 'turns' }, inputs: { stop: true } },
      { controls: { position: 1.5, units: 'turns' }, inputs: { stop: true } },
      { controls: { position: 1.5, units: 'turns' }, inputs: { stop: 0 } },
      { controls: { position: -70000 }, inputs: { stop: 0 } },
      { controls: { position: -70000 } },
      { unwired: true },
      {},
    ]),
  ],
})
