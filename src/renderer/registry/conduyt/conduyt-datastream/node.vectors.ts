/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { f32le, plugged, story } from '../../../../../tests/helpers/conduytStories'

const STREAMS = { datastreams: [{ name: 'temp', type: 7, unit: 'C' }, { name: 'led', type: 1, writable: true }, { name: 'label', type: 8, writable: true }] }

export default defineVectors({
  net: [
    // No name; a name the firmware lacks (its streams listed); read 10 times a second; pushed
    // values; written on change (a boolean, a number, a string, an object as JSON) to a writable
    // stream, not to a read-only one; reads refused (then left alone, living on pushes).
    story({ name: '' }, [
      { net: [...plugged([], STREAMS), { conduytStream: 0, data: f32le(20.5) }] },
      {},
      { controls: { name: 'humidity' } },
      { controls: { name: ' temp ' } },
      { controls: { name: 'temp' } },
      { controls: { name: 'temp' }, t: 1.53 },
      { controls: { name: 'temp' }, net: [{ conduytPush: [0xd1, 0, ...f32le(23.5)] }] },
      { controls: { name: 'temp', read: false }, inputs: { value: 3 } },
      { controls: { name: 'led' }, inputs: { value: true } },
      { controls: { name: 'led' }, inputs: { value: true } },
      { controls: { name: 'led' }, inputs: { value: 0.5 } },
      { controls: { name: 'label' }, inputs: { value: 'hi ✓' } },
      { controls: { name: 'label' }, inputs: { value: { a: [1, 2] } } },
      { controls: { name: 'label' }, inputs: { value: null } },
      { controls: { name: 'label' } },
      { controls: { name: 'label' } },
      { controls: { name: 'label' }, net: [{ conduytPush: [0xd1, 2, 2, 0, 0x6f, 0x6b] }] },
      { controls: { name: 'label' } },
      { unwired: true, controls: { name: 'label' } },
    ]),
  ],
})
