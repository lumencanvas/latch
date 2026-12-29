/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the
 * page's geolocation scripted (tests/helpers/fakeNet.ts): absent until a story turns it on, then
 * fixes and errors reaching each watch between frames.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const here = { latitude: 33.4152, longitude: -111.8315, accuracy: 35, altitude: null, speed: null }
const moving = { latitude: 33.4161, longitude: -111.8302, accuracy: 8.5, altitude: 372.25, speed: 1.75 }
const run = (precise?: unknown, net?: Step['net'], stop?: boolean): Step => ({
  inputs: {},
  controls: precise === undefined ? {} : { precise },
  ...(net ? { net } : {}),
  ...(stop ? { stop } : {}),
})

export default defineVectors({
  net: [
    // Waiting, located, Updated once per new fix (two in one frame fire it once), the errors
    // (the fix kept), a fix clearing the error; Precise changed (the watch restarted, the fix
    // kept, not Updated), once with a fix and an error landing for the old watch in that frame
    // (the fix kept, the error not); Stop and Play (a new watch, the old fix gone).
    [
      run(undefined, [{ geoOn: true }]),
      run(),
      run(undefined, [{ geoFix: here }]),
      run(),
      run(undefined, [{ geoFix: here }, { geoFix: moving }]),
      run(undefined, [{ geoError: 3 }]),
      run(undefined, [{ geoError: 2 }]),
      run(undefined, [{ geoError: 1 }]),
      run(undefined, [{ geoFix: moving }]),
      run(true),
      run(true, [{ geoFix: here }]),
      run('yes', [{ geoFix: moving }, { geoError: 2 }]),
      run(0, [{ geoError: 1 }]),
      run(0, [{ geoFix: moving }], true),
      run(0),
      run(0, [{ geoFix: moving }]),
    ],
    // No geolocation: said, and not asked again when it appears (only a new watch would).
    [
      run(),
      run(undefined, [{ geoOn: true }, { geoFix: here }]),
      run(true),
      run(true, [{ geoFix: here }]),
    ],
  ],
})
