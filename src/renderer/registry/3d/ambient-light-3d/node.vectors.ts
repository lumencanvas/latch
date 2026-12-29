/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  sequences: [
    // A wired colour as the light keeps it (`userData.colorHex`): short and long hex in either case,
    // Color's [r, g, b] and { r, g, b }, the same colour again, and what isn't one.
    ['#ABC', '#ABC', ' #FfEe00 ', [1, 0.5, 0], { r: 255, g: 0, b: 128 }, 'nope', null, '#abc'].map((color, f) => ({
      inputs: { color, intensity: f % 3 ? f * 0.25 : undefined },
      controls: { color: '#ff0000' },
    })),
  ],
})
