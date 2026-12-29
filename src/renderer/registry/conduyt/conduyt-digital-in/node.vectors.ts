/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // A pull-up button: pressed reads low; down and up for one frame each; without the pull-up and
    // active high; a pin that doesn't exist.
    story({ pin: '2' }, [
      { net: [...plugged(), { conduytPin: 2, value: 1 }] },
      {},
      {},
      { net: [{ conduytPin: 2, value: 0 }] },
      {},
      {},
      { net: [{ conduytPin: 2, value: 1 }] },
      {},
      { controls: { pullup: false, activeLow: false } },
      { controls: { pullup: false, activeLow: false } },
      { controls: { pin: '40' }, net: [{ conduytRule: { cmd: 'PIN_MODE', first: 40, nak: 'INVALID_PIN' } }] },
      { controls: { pin: '40' } },
      { controls: { pin: 'D2' } },
      { controls: { pin: 'D2' } },
    ]),
  ],
})
