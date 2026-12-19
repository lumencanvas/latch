/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // 0–1 scaled to a byte and rounded, clamped both ends; 0–255 as given; a pin change.
    story({ pin: 9 }, [
      { net: plugged() },
      {},
      { inputs: { value: 0.5 } },
      { inputs: { value: 0.5 } },
      { inputs: { value: 1.7 } },
      { inputs: { value: -1 } },
      { inputs: { value: 200.4 }, controls: { range: 'byte' } },
      { inputs: { value: '17' }, controls: { range: 'byte' } },
      { inputs: { value: 17 }, controls: { range: 'byte', pin: 10 } },
      { inputs: { value: 17 }, controls: { range: 'byte', pin: 10 } },
      { controls: { value: 0.25, pin: 10 } },
    ]),
  ],
})
