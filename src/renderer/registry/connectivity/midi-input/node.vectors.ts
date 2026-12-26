/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const keys: NetEvent = { midiPlug: 'k', name: 'Keys', kind: 'input' }
const pads: NetEvent = { midiPlug: 'p', name: 'Pads', kind: 'input' }
const midi = (port: string, ...bytes: number[]): NetEvent => ({ midiIn: port, bytes })

/** Frames on the scripted MIDI: each one's events before it, on these controls. */
const story = (controls: Record<string, unknown>, frames: Array<NetEvent[] | { net: NetEvent[]; controls?: Record<string, unknown>; perfNow?: number }>): Step[] =>
  frames.map((f) => (Array.isArray(f) ? { inputs: {}, controls, net: f } : { inputs: {}, controls: { ...controls, ...f.controls }, net: f.net, ...(f.perfNow === undefined ? {} : { perfNow: f.perfNow }) }))

export default defineVectors({
  net: [
    // Every input: access is asked for, granted before the next frame, and a keyboard plugged in
    // later is picked up. Notes, held notes, CC, then the rest with Everything.
    story({ device: '', messages: 'all' }, [
      [],
      [keys],
      [midi('k', 0x90, 60, 100), midi('k', 0xb0, 7, 64)],
      [midi('k', 0x90, 64, 127), midi('k', 0x90, 67, 1)],
      [midi('k', 0x80, 64, 0), midi('k', 0x90, 60, 0)],
      [midi('k', 0xe0, 0, 64), midi('k', 0xc0, 5), midi('k', 0xd0, 127), midi('k', 0xa0, 60, 3), midi('k', 0xf8), midi('k', 0xf2, 1, 2)],
      [midi('k', 0xe0, 127, 127), midi('k', 0xe0, 0, 0), midi('k', 0x80, 67, 9)],
      [],
    ]),
    // One device by name among two; a channel filter; renaming the device, unplugging, plugging
    // back in; turning the node off and on.
    story({ device: 'Pads', channel: 2 }, [
      [keys, pads],
      [midi('k', 0x92, 40, 100), midi('p', 0x92, 36, 90), midi('p', 0x93, 37, 90)],
      { net: [midi('p', 0xb2, 1, 127), midi('p', 0x92, 36, 0)], controls: { channel: -1 } },
      { net: [midi('p', 0x95, 38, 64)], controls: { channel: -1, device: 'Keys' } },
      { net: [midi('k', 0x91, 50, 64), midi('p', 0x91, 51, 64)], controls: { channel: -1, device: 'Keys' } },
      { net: [{ midiUnplug: 'k' }], controls: { channel: -1, device: 'Keys' } },
      { net: [{ midiPlug: 'k', name: 'Keys', kind: 'input' }, midi('k', 0x90, 70, 70)], controls: { channel: -1, device: 'Keys' } },
      { net: [midi('k', 0x90, 71, 70)], controls: { channel: -1, device: 'Keys', enabled: false } },
      { net: [midi('k', 0x90, 72, 70)], controls: { channel: -1, device: 'Keys', enabled: true } },
      { net: [midi('k', 0x90, 73, 70)], controls: { channel: -1, device: 'Keys', enabled: true } },
    ]),
    // Access refused; asking again soon after is refused at once.
    story({ device: '' }, [
      { net: [{ midiRefuse: 'NotAllowedError' }, keys], perfNow: 1000 },
      { net: [], perfNow: 1100 },
      { net: [], controls: { device: 'Keys' }, perfNow: 1200 },
      { net: [], controls: { device: 'Keys' }, perfNow: 1300 },
    ]),
    story({ device: '' }, [[{ midiRefuse: 'AbortError' }], [], []]),
  ],
})
