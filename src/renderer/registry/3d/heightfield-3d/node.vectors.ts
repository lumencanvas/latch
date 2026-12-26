/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const grid = { $texture: 'grid' }

const sizes: Record<string, unknown>[] = [
  { resolution: 128 },
  { resolution: 128 },
  { resolution: 64 },
  { resolution: 64, width: 10 },
  { resolution: 64, width: 10, depth: 7 },
  { resolution: 600, width: 10 },
  { resolution: 1, depth: 0 },
  { resolution: '12', depth: -3 },
  { resolution: 128 },
]

export default defineVectors({
  sequences: [
    // The grid rebuilt only when its size changes (each new one turned to lie flat), back again too.
    sizes.map((controls) => ({ inputs: {}, controls })),
    // Maps wired and unwired: the colour is white under a Color Map and the control's without.
    [
      { inputs: { heightMap: grid }, controls: { color: '#ff0000' } },
      { inputs: { heightMap: grid, colorMap: grid }, controls: { color: '#ff0000' } },
      { inputs: { colorMap: grid }, controls: { color: '#00ff00', wireframe: true } },
      { inputs: {}, controls: { color: '#00ff00', wireframe: true } },
      { inputs: { heightMap: grid }, controls: { color: 'bogus' } },
      { inputs: { heightMap: null, colorMap: grid }, controls: { color: '#123456' } },
    ],
    // Height from the wire over the control (bump half of it), and the position.
    [
      { inputs: { height: 3, posX: 1, posY: -2, posZ: 0.5 }, controls: { height: 1 } },
      { inputs: { height: -0.5 }, controls: { height: 1, roughness: 2 } },
      { inputs: { height: '2' }, controls: { height: 1, roughness: -1 } },
      { inputs: { height: null }, controls: { height: 0.25, roughness: 0.3 } },
    ],
  ],
})
