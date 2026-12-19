/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const ramp = (n: number) => Array.from({ length: n }, (_, i) => (i % 7) / 6)

export default defineVectors({
  sequences: [
    // Values grow past the copies' room (16, then steps of 64), and the shape changes: each makes
    // a new mesh, keeping the geometry only when the shape is the same.
    [3, 20, 70, 70, 140, 10].map((n, f) => ({
      inputs: { values: ramp(n), spin: f * 0.25 },
      controls: { shape: ['box', 'box', 'sphere', 'torus', 'octahedron', 'tetrahedron'][f], valueMode: ['height', 'scale', 'none'][f % 3] },
    })),
    // Positions as lists and as objects (with their own sizes), and what's dropped.
    [
      [[0, 1, 2], [1, 2, 3, 0.5], { x: 1, y: '2', z: null, s: 2 }, { x: '1' }, [5], ['a', 'b', 'c', 'd'], { x: -0, y: NaN }],
      [[1, 1], [2, 2, 2, null], [3, 3, 3, '4']],
      [],
      'not a list',
    ].map((positions, f) => ({ inputs: { positions, values: f === 1 ? [0.5, 2] : undefined }, controls: { shape: 'cone', size: 0.5 } })),
    // A wired material replaces the node's own, and the node's comes back when it goes.
    [true, true, false, true].map((wired) => ({ inputs: { material: wired ? { $grid3d: 'material3d' } : undefined, values: ramp(5) }, controls: { color: '#00ff00', color2: '#0000ff', emissive: 1 } })),
    // The cylinder and the seeded cloud, the colours blended the short way round the hue circle.
    ['cylinder', 'cylinder', 'box'].map((shape, f) => ({ inputs: {}, controls: { shape, layout: 'random', count: 30 + f * 40, seed: f, color: '#ff0000', color2: '#ff00ff' } })),
  ],
})
