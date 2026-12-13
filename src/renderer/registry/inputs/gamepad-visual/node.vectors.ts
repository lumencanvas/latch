/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const buttons = (pressed: Record<string, unknown> = {}) => ({
  a: 0, b: 0, x: 0, y: 0, l1: 0, r1: 0, l2: 0, r2: 0, select: 0, start: 0, l3: 0, r3: 0, up: 0, down: 0, left: 0, right: 0, home: 0,
  ...pressed,
})
const state = (over: Record<string, unknown> = {}) => ({ connected: false, buttons: buttons(), axes: { lx: 0, ly: 0, rx: 0, ry: 0 }, ...over })

export default defineVectors({
  extra: [
    // A pad's state in: copied, connected (its other keys kept).
    { inputs: { state: state({ id: 'Pad', player: 2, buttons: buttons({ a: 1, l2: 0.25 }), axes: { lx: 0.5, ly: -1, rx: 0, ry: 0 } }) }, controls: {} },
    // Touches over it: each button the larger, each stick axis the one further out (touch on a tie;
    // as given, text and all); the pad's id, else the touch's.
    {
      inputs: { state: state({ id: 'Pad', buttons: buttons({ a: 1, b: 0.5 }), axes: { lx: 0.5, ly: -0.5, rx: 0.2, ry: 0 } }) },
      controls: { interactive: state({ connected: true, id: 'Touch', buttons: buttons({ b: 1, x: '1', y: 'z', home: null }), axes: { lx: -0.5, ly: '0.9', rx: 0.1 } }) },
    },
    // Touches alone: connected only as the touch says (`||` hands back its value as it is).
    { inputs: {}, controls: { interactive: state({ connected: undefined, buttons: buttons({ start: 1 }), axes: { lx: 1, ly: 0, rx: 0, ry: 0 } }) } },
    { inputs: {}, controls: { interactive: state({ connected: 'yes', id: 'Touch' }) } },
    // Shapes that aren't a state: buttons as a list (no named buttons), none, an array, a number.
    { inputs: { state: { connected: true, buttons: [1, 1], axes: {} } }, controls: { interactive: { buttons: null, axes: {} } } },
    { inputs: { state: [state()] }, controls: { interactive: 3 } },
    { inputs: { state: { buttons: {}, axes: [0.5] } }, controls: { interactive: { buttons: {}, axes: { lx: 0.25 } } } },
  ],
})
