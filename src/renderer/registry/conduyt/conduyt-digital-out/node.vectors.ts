/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Nothing wired, then a Board still connecting; connected: the pin set up once, written on
    // change only; inverted; another pin (set up again); a board that refuses the pin's mode
    // (shown, not tried again).
    story({ pin: 13 }, [
      { unwired: true },
      { net: plugged() },
      {},
      { inputs: { value: true } },
      { inputs: { value: true } },
      { inputs: { value: 0 } },
      { inputs: { value: 2 } },
      { inputs: { value: 2 }, controls: { invert: true } },
      { inputs: { value: 'true' }, controls: { pin: 7.4 } },
      { inputs: { value: 'true' }, controls: { pin: 7.4 } },
      { controls: { pin: 2, value: true }, net: [{ conduytRule: { cmd: 'PIN_MODE', first: 2, nak: 'PIN_MODE_UNSUPPORTED' } }] },
      { controls: { pin: 2, value: true } },
      { controls: { pin: 2, value: false } },
      { controls: { pin: 3, value: true } },
      { controls: { pin: 3, value: true }, net: [{ conduytRule: { cmd: 'PIN_WRITE', nak: 'INVALID_PIN' } }] },
      { controls: { pin: 3, value: false } },
      { controls: { pin: 3, value: false }, net: [{ conduytRule: null }] },
      { controls: { pin: 3, value: true } },
      { controls: { pin: 3, value: true } },
    ]),
  ],
})
