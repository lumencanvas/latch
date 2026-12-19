/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { f32le, plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Begun as a DHT22, read every 2 s; a DHT11 begun again; a reply too short to read.
    story({ pin: 4 }, [
      { net: [...plugged(['dht']), { conduytModule: 'dht', data: [...f32le(21.5), ...f32le(40.25)] }] },
      {},
      {},
      { t: 1.5 },
      { t: 3.2, net: [{ conduytModule: 'dht', data: [...f32le(-4.75), ...f32le(88)] }] },
      { t: 3.3 },
      { t: 3.4, controls: { type: 11 } },
      { t: 3.5, controls: { type: 11 } },
      { t: 3.6, controls: { type: 11 } },
      { t: 5.7, controls: { type: 11 }, net: [{ conduytModule: 'dht', data: [1, 2, 3] }] },
      { t: 5.8, controls: { type: 11 } },
    ]),
  ],
})
