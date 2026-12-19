/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const square = '0, 0, 0; 1, 0, 0; 1, 1, 0; 0, 1, 0'

export default defineVectors({
  sequences: [
    // One node through its forms: a thin line, closed (a loop, another object), smooth, then a
    // tube (the line dropped), its thickness changed, a smooth closed tube, thin again (the tube
    // dropped, its material kept), and a loop that can't close (two points).
    [
      { points: square },
      { points: square, closed: true },
      { points: square, closed: true, smooth: true },
      { points: square, smooth: true },
      { points: square, thickness: 0.1 },
      { points: square, thickness: 0.3 },
      { points: square, thickness: 0.3, smooth: true, closed: true },
      { points: square, thickness: 0.3, closed: true },
      { points: square },
      { points: '0, 0, 0; 1, 1, 1', closed: true },
      { points: '0, 0, 0; 1, 1, 1', closed: true, smooth: true },
      { points: '0, 0, 0; 1, 1, 1', closed: true, thickness: 0.2 },
    ].map((controls) => ({ inputs: {}, controls: { color: '#e0e0e0', ...controls } })),
    // Smooth curves through awkward points: repeated points, a point doubled back, two points,
    // three closed, z missing and as text.
    [
      '0, 0, 0; 0, 0, 0; 1, 0, 0; 1, 0, 0',
      '0, 0, 0; 1, 0, 0; 0, 0, 0',
      '-1, 2; 3, -4',
      '0, 0, 0; 2, 0, 1; 1, 3, -1',
      '0, 0; 1e-3, 1e-3, 1e-3; 5, 5, 5; -5, 2, 0.5',
    ].map((points, i) => ({ inputs: {}, controls: { points, smooth: true, closed: i === 3 } })),
    // Wired points: a flat list (three to a point), items, junk, under two points (the error and
    // a line at the origin), null; thickness wired over the control; colour and place.
    [
      { inputs: { points: [0, 0, 0, 1, 1, 1, 2, 0] }, controls: {} },
      { inputs: { points: [[0, 0, 0], { x: 1, y: '2', z: 3 }, [2], 'x'], posX: 2 }, controls: { color: '#ff0000' } },
      { inputs: { points: [[1, 1, 1]], posY: '3', posZ: 'x' }, controls: {} },
      { inputs: { points: null }, controls: {} },
      { inputs: { points: [0, 0, 0, 1, 0, 0], thickness: 0.5 }, controls: { thickness: 0 } },
      { inputs: { points: [0, 0, 0, 1, 0, 0], thickness: -1 }, controls: { thickness: 0.2 } },
      { inputs: { points: [0, 0, 0, 1, 0, 0], posX: 4 }, controls: { color: 'rebeccapurple', thickness: 'x' } },
    ],
  ],
})
