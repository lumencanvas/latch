/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): DMX
 * interfaces on the scripted Web Serial (tests/helpers/fakeSerial.ts), as ports the page may use,
 * numbered from 1. Each frame's `performance.now()` is its time, which paces the frames sent.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

type F = Omit<Step, 'inputs' | 'controls'> & { inputs?: Step['inputs']; controls?: Record<string, unknown> }
const base = { interface: 'enttec-pro', address: 1, range: '255', rate: 40, blackoutOnStop: true }
/** Frames 0.1 s apart from 1 s unless a frame says otherwise; controls and inputs carry over. */
const story = (list: F[], controls: Record<string, unknown> = base): Step[] => {
  let c = controls
  let inputs: Record<string, unknown> = {}
  let t = 0.9
  return list.map((f) => {
    c = { ...c, ...f.controls }
    inputs = f.inputs ?? inputs
    t = f.t ?? Math.round((t + 0.1) * 1000) / 1000
    return { ...f, t, perfNow: t * 1000, inputs, controls: c }
  })
}
/** `n` frames `dt` apart from `t`. */
const run = (n: number, t: number, dt = 0.1): F[] => Array.from({ length: n }, (_, i) => ({ t: Math.round((t + i * dt) * 10000) / 10000 }))

const FTDI = '0403:6001'

export default defineVectors({
  net: [
    // A Pro widget: nothing until it's chosen (the error stays until it opens), then a frame each
    // frame at the rate's interval, scheduled from the last (25 ms at 40 a second, 33⅓ at 30, a
    // second at 1); levels from the start address, 0–1 scaled, the blackout input, DMXKing's
    // labels, an unknown interface read as a Pro.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }] }], inputs: { channels: [255, 128, 0] } },
      { net: [{ serialPick: 1 }], choose: true },
      { t: 1.2 },
      { t: 1.21 },
      { t: 1.225 },
      { t: 1.3 },
      { t: 1.31 },
      { t: 1.32 },
      { t: 1.325 },
      { t: 1.4, inputs: { channels: [1, 0.5, -1, 2, '0.25', null, true, 'x'] }, controls: { range: '1' } },
      { t: 1.5, inputs: { channels: [10, 20, 30] }, controls: { range: '255', address: 511 } },
      { t: 1.6, controls: { address: 'x' } },
      { t: 1.7, controls: { address: 0 } },
      { t: 1.8, inputs: { channels: [300, 5.5, null, false, '7'], blackout: 1 }, controls: { address: '2.5' } },
      { t: 1.9, inputs: { channels: [9], blackout: true } },
      { t: 2.0, inputs: { channels: [9], blackout: false }, controls: { interface: 'dmxking-a' } },
      { t: 2.1, controls: { interface: 'dmxking-b', rate: '30' } },
      { t: 2.12 },
      { t: 2.134 },
      { t: 2.2, controls: { interface: 'bogus', rate: 0 } },
      { t: 2.3, controls: { rate: -3 } },
      { t: 2.4 },
      { t: 3.3 },
      { t: 3.4, controls: { rate: 100 } },
      { t: 3.42 },
      { t: 3.43 },
    ]),
    // Open DMX: a break before each frame, at most 30 a second. Another port chosen while one is
    // open: the first let go (no blackout), the second opened. One whose browser can't send a
    // break stops and tries again every 2 s.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }, { usb: FTDI, signals: false }] }, { serialPick: 1 }], choose: true, inputs: { channels: [1, 2, 3] }, controls: { interface: 'open-dmx', rate: 44 } },
      { t: 1.1 },
      { t: 1.125 },
      { t: 1.1334 },
      { t: 1.2 },
      { t: 1.3, net: [{ serialPick: 2 }], choose: true },
      { t: 1.4 },
      { t: 1.5 },
      { t: 3.3 },
      { t: 3.4 },
      { t: 3.5, controls: { interface: 'enttec-pro' } },
      ...run(2, 5.4),
    ]),
    // Opening fails: tried again 2 s later. The interface unplugged and plugged back in is a new
    // port with the same USB ids, taken in its place when it's the only one; two the same are
    // never guessed between. Writes that fail stop it, and it tries again until they don't.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }] }, { serialOpenFail: 'Failed to open serial port.', port: 1 }, { serialPick: 1 }], choose: true, inputs: { channels: [5] } },
      { t: 1.1 },
      { t: 2.0, net: [{ serialPorts: [{ usb: FTDI }, { usb: '1a86:7523' }] }] },
      { t: 3.1 },
      { t: 3.2 },
      { t: 5.1 },
      { t: 5.2 },
      { t: 5.3, net: [{ serialWriteFail: 'The device has been lost.' }] },
      { t: 5.4 },
      { t: 7.3 },
      { t: 7.4, net: [{ serialWriteFail: null }] },
      { t: 9.3 },
      { t: 9.4 },
      { t: 9.5, net: [{ serialPorts: [2, { usb: FTDI }, { usb: FTDI }] }, { serialOpenFail: 'Failed to open serial port.', port: 2 }, { serialWriteFail: 'The device has been lost.' }] },
      { t: 9.6 },
      { t: 11.6 },
      { t: 13.6 },
    ]),
    // A stuck interface: a frame that doesn't go holds the next ones back; after a second it is let
    // go (the writer aborted when closing it waits on that frame too) and tried again 2 s later.
    // Stop sends a blackout and closes; Play opens the same interface again without asking. With
    // Blackout on Stop off, Stop only closes. A chooser cancelled chooses nothing; a port with
    // no USB ids is still chosen.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }, {}] }, { serialPick: 1 }], choose: true, inputs: { channels: [7, 7] } },
      { t: 1.1 },
      { t: 1.2, net: [{ serialWriteHang: true }] },
      { t: 1.3 },
      { t: 1.9 },
      { t: 2.2 },
      { t: 2.6, net: [{ serialWriteHang: false }] },
      { t: 3.2 },
      { t: 4.2 },
      { t: 4.3 },
      { t: 4.4, stop: true },
      { t: 4.5 },
      { t: 4.6, controls: { blackoutOnStop: false } },
      { t: 4.7, stop: true },
      { t: 4.8 },
      { t: 4.9, net: [{ serialPick: false }], choose: true },
      { t: 5.0 },
      { t: 5.1, net: [{ serialPick: 2 }], choose: true },
      { t: 5.2 },
      { t: 5.3, controls: { interface: 'open-dmx' } },
      { t: 5.4, stop: true, controls: { blackoutOnStop: true } },
      { t: 5.5 },
    ]),
    // Kiosk mode: the interface whose USB ids were saved with the node is opened without a click,
    // looked for every 3 s while none is: never one of two alike, never one something else holds
    // open, never a port without ids, never with no ids saved or ids that aren't ids; outside
    // kiosk mode, never.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }, { usb: FTDI }, {}] }], inputs: { channels: [1] }, controls: { usb: FTDI } },
      { t: 1.1, net: [{ kiosk: true }] },
      { t: 2.0 },
      { t: 4.0 },
      { t: 4.1, net: [{ serialPorts: [{ usb: FTDI, open: true }, 3] }] },
      { t: 7.1, net: [{ serialPorts: [1, 3] }] },
      { t: 7.2 },
      { t: 7.3 },
    ], { ...base, usb: FTDI }),
    // A port something else holds open can't be opened; the one other port with its USB ids is
    // taken in its place. Another chosen while a frame is stuck: the stuck port let go of (its
    // flush waits a second, then it's aborted), the new one opened, written to once the stuck
    // frame's second is up. Stuck while Stop's blackout goes out, or stopped while a stuck port is
    // still being let go of: Play's open waits its turn on the port; a frame's second running out
    // just as Stop is pressed counts first. Open DMX's blackout has its break.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }, { usb: FTDI, open: true }, { usb: '16c0:05dc' }] }, { serialPick: 2 }], choose: true, inputs: { channels: [3] } },
      { t: 1.1 },
      { t: 3.0 },
      { t: 3.1 },
      { t: 3.2, net: [{ serialWriteHang: true }] },
      { t: 3.3, net: [{ serialPick: 3 }], choose: true },
      { t: 3.4, net: [{ serialWriteHang: false }] },
      { t: 4.2 },
      { t: 4.3 },
      { t: 4.4, stop: true },
      { t: 4.5, net: [{ serialWriteHang: true }] },
      { t: 4.6, controls: { interface: 'open-dmx' } },
      { t: 5.5 },
      { t: 5.6, stop: true },
      { t: 6.0 },
      { t: 6.5 },
      { t: 6.6 },
      { t: 7.6, stop: true },
      { t: 8.6 },
      { t: 8.7, net: [{ serialWriteHang: false }] },
      { t: 8.8, stop: true },
      { t: 8.9 },
      { t: 9.0, net: [{ serialWriteHang: true }], controls: { interface: 'enttec-pro' } },
      { t: 9.1, stop: true },
      { t: 9.6, net: [{ serialWriteHang: false }] },
      { t: 10.1 },
      { t: 10.2 },
    ]),
    // Another interface chosen whose open fails, in the same frame the first is let go of.
    story([
      { net: [{ serialPorts: [{ usb: FTDI }, { usb: '1a86:7523' }, { usb: '1a86:7523' }] }, { serialPick: 1 }], choose: true, inputs: { channels: [4] } },
      { t: 1.1 },
      { t: 1.2, net: [{ serialOpenFail: 'Failed to open serial port.', port: 2 }, { serialPick: 2 }], choose: true },
      { t: 1.3 },
    ]),
    story([
      { net: [{ serialPorts: [{ usb: FTDI }] }, { kiosk: true }], inputs: { channels: [1] }, controls: { usb: '0403-6001' } },
      { t: 4.0, controls: { usb: 'abcd:ef01' } },
      { t: 7.0, controls: { usb: null } },
      { t: 10.0, controls: { usb: '0403:6001' } },
      { t: 10.1 },
      { t: 10.2, stop: true },
      { t: 10.3 },
    ]),
  ],
})
