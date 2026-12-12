/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Begun; brightness then a fill; one colour per pixel, a short list repeating its last;
    // brightness alone; more pixels (begun again, brightness sent again); unwired (cleared).
    story({ pin: 6, count: 3 }, [
      { net: plugged(['servo', 'neopixel']) },
      {},
      {},
      {},
      { inputs: { colors: ['#ff0000', [0, 1, 0]] } },
      { inputs: { colors: ['#ff0000', [0, 1, 0]] } },
      { inputs: { colors: ['#ff0000', [0, 1, 0]] }, controls: { brightness: 1 } },
      { inputs: { colors: null }, controls: { brightness: 1, colors: '#102030', count: 600 } },
      { controls: { brightness: 1, colors: 'nope', count: 2 } },
      { controls: { brightness: 1, colors: 'nope', count: 2 } },
      { unwired: true },
      {},
    ]),
  ],
})
