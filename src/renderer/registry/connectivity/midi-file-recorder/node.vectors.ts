/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): takes
 * played on scripted MIDI inputs and wired notes, written as files the fake logs byte for byte
 * (downloads and library adds), named on the frame's `Date.now()`.
 *
 * A Stop frame's `performance.now()` is the frame before's: Stop finishes the take where it reads
 * it, and natively a node's dispose has the last frame's. A take Stop finishes is named without
 * {date} and {time}: what Stop reads isn't recorded, and natively a dispose has no clock.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const keys: NetEvent = { midiPlug: 'k', name: 'Keys', kind: 'input' }
const pads: NetEvent = { midiPlug: 'p', name: 'Pads', kind: 'input' }
const on = (port: string, bytes: number[], timeStamp?: number): NetEvent => ({ midiIn: port, bytes, timeStamp })

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; perfNow: number; t?: number; stop?: boolean; action?: 'record' | 'stop' | 'save' }

/** Frames on the scripted network and MIDI; controls carry over from frame to frame. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, net: f.net ?? [], perfNow: f.perfNow, t: f.t, stop: f.stop, action: f.action }
  })
}

export default defineVectors({
  // A running flow has bellows loaded; the native writer is always there.
  prepare: () => import('bellowsjs'),
  net: [
    // A controller between Record and Stop, downloaded under the default name: what came before
    // Record is left out, a time stamp past the frame is the frame's, one missing is the frame's,
    // clock and sysex are left out, a note on at velocity 0 is a note off, and the note still held
    // at Stop is released there. A take with nothing in it makes no file.
    story({}, [
      { perfNow: 1000, net: [keys] },
      { perfNow: 1100, net: [on('k', [0x90, 60, 100], 1050)] },
      { perfNow: 1200, inputs: { record: 1 } },
      { perfNow: 1300, inputs: { record: 1 }, net: [on('k', [0x90, 62, 100], 1250), on('k', [0xb0, 1, 64], 1290)] },
      {
        perfNow: 1400,
        net: [
          on('k', [0x80, 62, 0], 1350), on('k', [0x90, 64, 100]), on('k', [0xe0, 0, 0x40], 1500), on('k', [0xc0, 5], 1390),
          on('k', [0xd0, 30], 1391), on('k', [0xa0, 64, 20], 1392), on('k', [0xf8], 1393), on('k', [0xf0, 0x7e, 0xf7], 1394),
          on('k', [0x90, 65, 90], 1395), on('k', [0x90, 65, 0], 1396),
          // Out of time order within one tick: the file has them in time order.
          on('k', [0xb0, 2, 10], 1397.6), on('k', [0xb0, 2, 20], 1397.4),
        ],
      },
      // The file is written after Stop's frame, before the next, and named at Stop's time: the next
      // frame is a second later here.
      { perfNow: 1500, t: 1.9, inputs: { stop: 1 } },
      { perfNow: 1600, t: 2.1 },
      { perfNow: 1700, t: 2.2, inputs: { record: true } },
      { perfNow: 1800, t: 2.3, inputs: { stop: true } },
      { perfNow: 1900, t: 2.4 },
    ]),
    // Wired notes only: Gate holds Note (rounded, held to 0–127), a new note ends the one held,
    // Velocity as 0–1 or 1–127. Kept in the library and not downloaded; a name with characters a
    // file can't hold. Then downloaded and added with the library full (the download still goes),
    // BPM held to 20–300; then neither (kept for Save); an empty name, BPM not a number.
    story({ source: 'wired', bpm: 90, filename: '  my/take:*?  ', autoDownload: false, toAssets: true }, [
      { perfNow: 1000, inputs: { record: 1, gate: true, note: 60.4, velocity: 0.5 } },
      { perfNow: 1250, inputs: { gate: true, note: 62, velocity: 100 } },
      { perfNow: 1500, inputs: { gate: false, note: 62 } },
      { perfNow: 1600, inputs: { gate: 1, note: 200, velocity: 0 } },
      { perfNow: 1700, inputs: { gate: 1, note: -5, velocity: 2.5 } },
      { perfNow: 1800, inputs: { stop: 1, gate: 1, note: -5 } },
      { perfNow: 1900, inputs: { gate: 1, stop: 1 } },
      // Record while Stop is still held: Stop acts on its rising edge only.
      { perfNow: 2000, controls: { autoDownload: true, filename: '..take', bpm: 5 }, net: [{ assetRefuse: 'The quota has been exceeded.' }], inputs: { record: 1, gate: true, stop: 1 } },
      { perfNow: 2100, inputs: { record: 1, gate: false } },
      { perfNow: 2200, inputs: { stop: 1 } },
      { perfNow: 2300 },
      { perfNow: 2400, controls: { autoDownload: false, toAssets: false, filename: 7 }, net: [{ assetRefuse: null }], inputs: { record: 1, gate: 1, note: 72 } },
      { perfNow: 2500, inputs: { stop: 1, gate: 1, note: 72 } },
      { perfNow: 2600 },
      { perfNow: 2700, controls: { toAssets: true, filename: '', bpm: 'fast' }, inputs: { record: 1, gate: 1, note: 48, velocity: 1 } },
      { perfNow: 2800, inputs: { stop: 1 } },
      { perfNow: 2900 },
    ]),
    // From one device, then every input, then wired only (the listener closed), then MIDI again
    // with a device unplugged. Stop of the flow mid-take writes it, with its held notes released.
    story({ inDevice: 'Keys', filename: 'take', bpm: 500 }, [
      { perfNow: 1000, net: [keys, pads] },
      { perfNow: 1100, inputs: { record: 1 } },
      { perfNow: 1200, net: [on('p', [0x90, 40, 90], 1150), on('k', [0x90, 60, 90], 1160)] },
      { perfNow: 1300, controls: { inDevice: '' }, net: [on('p', [0x90, 41, 90], 1250)] },
      { perfNow: 1400, net: [on('p', [0x90, 42, 90], 1350), on('k', [0x90, 43, 90], 1351)] },
      { perfNow: 1500, controls: { source: 'wired' }, net: [on('k', [0x80, 60, 0], 1450)] },
      { perfNow: 1600, net: [on('k', [0x90, 61, 90], 1550)] },
      { perfNow: 1700, controls: { source: 'midi' }, net: [{ midiUnplug: 'p' }] },
      { perfNow: 1800, net: [on('k', [0x80, 43, 0], 1790)] },
      { perfNow: 1800, stop: true },
      { perfNow: 2000 },
    ]),
    // MIDI refused: its error shows, and wired notes still record; Stop of the flow writes them.
    // Then a take Stop ended, with Stop of the flow before it's written: it's written then.
    story({ bpm: 150, filename: 'refused' }, [
      { perfNow: 1000, net: [{ midiRefuse: 'SecurityError' }] },
      { perfNow: 1100, inputs: { record: 1, gate: 1, note: 64 } },
      { perfNow: 1200, inputs: { gate: 1, note: 64 } },
      { perfNow: 1200, stop: true },
      { perfNow: 1400 },
      { perfNow: 1500, controls: { filename: 'late' }, inputs: { record: 1, gate: 1, note: 65 } },
      { perfNow: 1600, inputs: { stop: 1 } },
      { perfNow: 1600, stop: true },
      { perfNow: 1700 },
    ]),
    // The buttons: Save with nothing recorded, Record (twice: one take), Stop, then Save keeps the last
    // take while another is recorded, and a take the wire began is stopped with the button.
    story({ source: 'wired', filename: 'button', autoDownload: false }, [
      { perfNow: 1000, action: 'save' },
      { perfNow: 1100, action: 'record' },
      { perfNow: 1200, inputs: { gate: 1, note: 60 } },
      { perfNow: 1300, action: 'record', inputs: { gate: 1, note: 61 } },
      { perfNow: 1400, action: 'stop', inputs: { gate: 1, note: 61 } },
      { perfNow: 1500 },
      { perfNow: 1600, action: 'save' },
      { perfNow: 1700, action: 'stop' },
      { perfNow: 1800, inputs: { record: 1, gate: 1, note: 70 } },
      { perfNow: 1900, action: 'save', inputs: { record: 1, gate: 1, note: 70 } },
      { perfNow: 2000, action: 'stop', controls: { filename: 'second' }, inputs: { record: 1 } },
      { perfNow: 2100, action: 'save' },
    ]),
  ],
})
