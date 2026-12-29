/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { GamepadScript } from '../../../../../tests/helpers/vectorFormat'

/** A standard pad: its pressed buttons by index, its four axes. */
const pad = (id: string, pressed: Record<number, number> = {}, axes = [0, 0, 0, 0], connected = true): GamepadScript => ({
  id,
  connected,
  buttons: Array.from({ length: 17 }, (_, i) => pressed[i] ?? 0),
  axes,
})
const B = pad('Pad B', {}, [0.05, -0.5, 1, -1])
type F = Omit<Step, 'inputs' | 'controls'> & { controls?: Record<string, unknown> }
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = { pad: 'auto', deadzone: 0.08 }
  return list.map((f) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: {}, controls }
  })
}

export default defineVectors({
  net: [
    // First connected: none; one in slot 1 (axes through the deadzone: inside it 0, the rest
    // rescaled to reach ±1); A pressed (Any Button once, not while held); an analog trigger under
    // half, then at half (Any Button again); a disconnected pad in slot 0 passed over; a pad with
    // four buttons and two axes (the rest 0); Home; listing throwing (no pads), then not.
    story([
      { net: [{ gamepads: [] }] },
      { net: [{ gamepads: [null, B] }] },
      { net: [{ gamepads: [null, pad('Pad B', { 0: 1 })] }] },
      { net: [{ gamepads: [null, pad('Pad B', { 0: 1 })] }] },
      { net: [{ gamepads: [null, pad('Pad B', { 6: 0.4 })] }] },
      { net: [{ gamepads: [null, pad('Pad B', { 7: 0.5 })] }] },
      { net: [{ gamepads: [pad('Gone', { 1: 1 }, [1, 1, 1, 1], false), pad('Pad B', { 7: 0.5 })] }] },
      { net: [{ gamepads: [{ id: 'Small', buttons: [0, 1, 0, 0], axes: [0.3, -0.3] }] }] },
      { net: [{ gamepads: [pad('Pad B', { 16: 1 })] }] },
      { net: [{ gamepadsFail: ['SecurityError', 'Use of the gamepad API is disallowed by permissions policy.'] }] },
      { net: [{ gamepadsFail: null }] },
    ]),
    // A slot by number: filled, empty, past the end; a number, '' (slot 0), -0 (slot 0), 1.5, a
    // spaced 'auto ', null (first connected). Deadzones: none, half, past the 0.99 cap, below 0, as
    // text, not a number (every axis NaN), null (0.08), true (0.99).
    story([
      {
        net: [{ gamepads: [pad('Zero', { 3: 1 }), null, pad('One', {}, [0.5, -0.25, 0.08, -0.08]), pad('Two', { 2: 1 }, [0.9, 0, 0, 0])] }],
        controls: { pad: '0' },
      },
      { controls: { pad: '1' } },
      { controls: { pad: '4' } },
      { controls: { pad: 3 } },
      { controls: { pad: '' } },
      { controls: { pad: '-0' } },
      { controls: { pad: '1.5' } },
      { controls: { pad: 'auto ' } },
      { controls: { pad: null } },
      { controls: { pad: '2', deadzone: 0 } },
      { controls: { deadzone: 0.5 } },
      { controls: { deadzone: 2 } },
      { controls: { deadzone: -1 } },
      { controls: { deadzone: '0.3' } },
      { controls: { deadzone: 'x' } },
      { controls: { deadzone: null } },
      { controls: { deadzone: true } },
    ]),
  ],
})
