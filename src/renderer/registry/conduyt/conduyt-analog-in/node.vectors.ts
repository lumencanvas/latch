/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // A0 read and smoothed, then unsmoothed; 12-bit; an Uno's analog pin by number; a pin that
    // can't read analog (the board's analog pins listed); an empty pin as A0.
    story({ pin: 'A0' }, [
      { net: [...plugged(), { conduytPin: 0, value: 512 }] },
      {},
      {},
      { net: [{ conduytPin: 0, value: 1023 }] },
      {},
      { controls: { smoothing: 0 } },
      { controls: { smoothing: 0, resolution: 4095 } },
      { controls: { smoothing: 2, pin: '15' }, net: [{ conduytPin: 15, value: 100 }] },
      { controls: { smoothing: 2, pin: '15' } },
      { controls: { pin: ' 3 ' }, net: [{ conduytRule: { cmd: 'PIN_MODE', first: 3, nak: 'PIN_MODE_UNSUPPORTED' } }] },
      { controls: { pin: ' 3 ' } },
      { controls: { pin: '' } },
      { controls: { pin: '' } },
      { unwired: true },
    ]),
  ],
})
