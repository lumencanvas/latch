/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { i32le, plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Attached, the count read each frame (more than 33 ms apart) with the module id before it;
    // turned both ways; reset on a rising edge only; then frames 20, 13, 17 and 40 ms apart: read
    // again 33 ms on, not sooner.
    story({ pinA: 2, pinB: 3 }, [
      { net: [...plugged(['servo', 'encoder']), { conduytModule: 'encoder', data: i32le(0) }] },
      {},
      {},
      { net: [{ conduytModule: 'encoder', data: i32le(5) }] },
      {},
      { net: [{ conduytModule: 'encoder', data: i32le(-3) }] },
      { inputs: { reset: true } },
      { inputs: { reset: 1 }, net: [{ conduytModule: 'encoder', data: i32le(0) }] },
      { inputs: { reset: 0 } },
      { t: 1.91, perfNow: 1910, net: [{ conduytModule: 'encoder', data: i32le(7) }] },
      { t: 1.93, perfNow: 1930 },
      { t: 1.943, perfNow: 1943 },
      { t: 1.96, perfNow: 1960 },
      { t: 2.0, perfNow: 2000 },
    ]),
    // Firmware without an encoder.
    story({}, [{ net: plugged() }, {}, {}]),
  ],
})
