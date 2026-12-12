/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { plugged, story } from '../../../../../tests/helpers/conduytStories'

export default defineVectors({
  net: [
    // Begun; the text in lines cut to the screen (empty lines skipped); bigger text; a 128×32
    // screen at 0x3D (begun again); unwired (cleared).
    story({ text: 'Hello from LATCH' }, [
      { net: plugged(['oled1306']) },
      {},
      {},
      { controls: { text: 'one\r\n\ntwo is a line much too long for the screen\nthree\nfour\nfive\nsix\nseven\neight\nnine' } },
      { controls: { text: 'héllo 🎛️ wörld, and then some more' } },
      { controls: { text: 'big', size: 2 } },
      { controls: { text: 'big', size: '9' } },
      { controls: { text: 'small', height: 32, address: 61 } },
      { controls: { text: 'small', height: 32, address: 61 } },
      { controls: { text: 'small', height: 32, address: 61 } },
      { unwired: true },
      {},
    ]),
  ],
})
