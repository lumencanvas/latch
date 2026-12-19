/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Mouse &
 * Touch on the fake host, whose pointers the stories script. Click fires when the press count
 * changes between frames (not on the first: presses before the node aren't clicks), however far
 * it jumped. Whole window holds the page pointer while chosen, and reads it instead.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  net: [
    // Already pressed twice before the first frame: no click. Hover, a press, held, two presses
    // between frames (one click), let go; then the whole window (held, its own pointer, and a click
    // from its different count), and back (let go).
    [
      { inputs: {}, controls: {}, net: [{ pointer: { presses: 2, x: 0.1, y: 0.2 } }] },
      { inputs: {}, controls: {}, net: [{ pointer: { x: 0.25, y: 0.75, inside: true, area: 'main-output' } }] },
      {
        inputs: {}, controls: {},
        net: [{ pointer: { down: true, buttons: 1, pressure: 0.5, presses: 3, clickX: 0.25, clickY: 0.75, dragX: 0.25, dragY: 0.75, touches: [[0.25, 0.75]] } }],
      },
      { inputs: {}, controls: {}, net: [{ pointer: { x: 0.3, dragX: 0.3, touches: [[0.3, 0.75]] } }] },
      { inputs: {}, controls: {}, net: [{ pointer: { presses: 5 } }] },
      { inputs: {}, controls: {}, net: [{ pointer: { down: false, buttons: 0, pressure: 0, touches: [] } }] },
      { inputs: {}, controls: { area: 'page' }, net: [{ pagePointer: { x: 0.9, y: 0.1, presses: 1, area: 'page', inside: true } }] },
      { inputs: {}, controls: { area: 'page' }, net: [{ pointer: { presses: 6 } }, { pagePointer: { wheel: 1.5 } }] },
      { inputs: {}, controls: { area: 'page' }, net: [{ pagePointer: { presses: 2, down: true, buttons: 3 } }] },
      { inputs: {}, controls: { area: 'output' } },
      { inputs: {}, controls: { area: 'other' } },
      { inputs: {}, controls: { area: 7 } },
    ],
    // Starting on the whole window; a pen (pressure, tilt) and three fingers, the second lifted;
    // the wheel both ways; then Output.
    [
      { inputs: {}, controls: { area: 'page' } },
      {
        inputs: {}, controls: { area: 'page' },
        net: [{ pagePointer: { pointerType: 'pen', pressure: 0.37, tiltX: -12.5, tiltY: 40, down: true, buttons: 1, presses: 1 } }],
      },
      {
        inputs: {}, controls: { area: 'page' },
        net: [{ pagePointer: { pointerType: 'touch', tiltX: 0, tiltY: 0, touches: [[0.1, 0.2], [0.5, 0.5], [0.9, 0.8]], presses: 4 } }],
      },
      { inputs: {}, controls: { area: 'page' }, net: [{ pagePointer: { touches: [[0.1, 0.2], [0.9, 0.8]], wheel: -2.25 } }] },
      { inputs: {}, controls: { area: 'page' }, net: [{ pagePointer: { wheel: 0.33 } }] },
      { inputs: {}, controls: {} },
    ],
  ],
})
