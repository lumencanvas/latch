/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const sig = (n: string) => `0000${n}-0000-1000-8000-00805f9b34fb`
const [HR, BODY, BATT, TEMP, HUM, PRES, MAKER, CSC, RSC] = ['2a37', '2a38', '2a19', '2a6e', '2a6f', '2a6d', '2a29', '2a5b', '2a53'].map(sig)
const nus = (n: string) => `6e40000${n}-b5a3-f393-e0a9-e50e24dcca9e`
const [RX, TX, CMD, CTL] = [nus('2'), nus('3'), nus('4'), nus('5')]
const MISSING = sig('beef')
const sensor: NetEvent = {
  bleDevice: {
    id: 'dev-s',
    name: 'Sensor',
    services: [
      { uuid: sig('180d'), characteristics: [{ uuid: HR, properties: ['notify'] }, { uuid: BODY, properties: ['read'], value: [1] }] },
      { uuid: sig('180f'), characteristics: [{ uuid: BATT, properties: ['read', 'notify'], value: [87] }] },
      {
        uuid: sig('181a'),
        characteristics: [
          { uuid: TEMP, properties: ['read'], value: [0xf3, 0xfd] },
          { uuid: HUM, properties: ['read'], value: [0xc6, 0x11] },
          { uuid: PRES, properties: ['read'], value: [0x02, 0x76, 0x0f, 0x00] },
        ],
      },
      { uuid: sig('180a'), characteristics: [{ uuid: MAKER, properties: ['read'], value: [0xef, 0xbb, 0xbf, 78, 111, 114, 100, 105, 99] }] },
      { uuid: sig('1816'), characteristics: [{ uuid: CSC, properties: ['notify'] }] },
      { uuid: sig('1814'), characteristics: [{ uuid: RSC, properties: ['notify'] }] },
      {
        uuid: nus('1'),
        characteristics: [
          { uuid: RX, properties: ['write', 'writeWithoutResponse'] },
          { uuid: TX, properties: ['notify'] },
          { uuid: CMD, properties: ['writeWithoutResponse'] },
          { uuid: CTL, properties: ['read', 'write'], value: [5] },
        ],
      },
    ],
  },
}
const uart: NetEvent = {
  bleDevice: {
    id: 'dev-u',
    name: 'UART',
    granted: true,
    services: [
      { uuid: nus('1'), characteristics: [{ uuid: RX, properties: ['write'] }, { uuid: TX, properties: ['notify', 'read'], value: [104, 105] }] },
      { uuid: sig('180d'), characteristics: [{ uuid: BODY, properties: ['read'], value: [9] }] },
    ],
  },
}
/** One service, so connecting and discovering take a frame each on a slow link. */
const slow: NetEvent = {
  bleDevice: { id: 'dev-l', name: 'Slow', services: [{ uuid: nus('1'), characteristics: [{ uuid: CTL, properties: ['read', 'write', 'notify'], value: [5] }] }] },
}
const S = { $bleDevice: 'dev-s' }
const L = { $bleDevice: 'dev-l' }
const note = (char: string, bytes: number[]): NetEvent => ({ bleNotify: 'dev-s', char, bytes })

type F = Omit<Step, 'inputs' | 'controls'> & { inputs?: Step['inputs']; controls?: Record<string, unknown> }
const base = { deviceId: '', serviceUUID: '', characteristicUUID: '', dataFormat: 'auto', enableNotifications: true, continuous: false }
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = base
  return list.map((f) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: f.inputs ?? {}, controls }
  })
}

export default defineVectors({
  net: [
    // Notifications: none wired; connecting off the frame, then subscribed; heart rate packets
    // (8-bit, 16-bit with RR intervals, energy, one too short to parse: dropped); switched to a
    // read-only characteristic (the old one stopped, the new one read); continuous reads with a
    // notification between; a write it refuses; the link drops, reconnects 2 s after the last
    // try, and subscribes again once its 2 s are up.
    story([
      { controls: { characteristicUUID: HR }, net: [sensor], t: 1 },
      { inputs: { device: S }, t: 1.1 },
      { inputs: { device: S }, t: 1.2 },
      { inputs: { device: S }, t: 1.3, net: [note(HR, [0x00, 72])] },
      { inputs: { device: S }, t: 1.4 },
      { inputs: { device: S }, t: 1.5, net: [note(HR, [0x11, 0x2c, 0x01, 0x00, 0x04, 0x00, 0x02])] },
      { inputs: { device: S }, t: 1.6, net: [note(HR, [0x08, 80, 0x10, 0x00])] },
      { inputs: { device: S }, t: 1.7, net: [note(HR, [0x01, 5])] },
      { controls: { characteristicUUID: BODY }, inputs: { device: S, read: true }, t: 1.8 },
      { inputs: { device: S, read: false }, t: 1.9 },
      { controls: { characteristicUUID: BATT, continuous: true }, inputs: { device: S }, t: 2 },
      { inputs: { device: S }, t: 2.1 },
      { inputs: { device: S }, t: 2.2, net: [note(BATT, [50])] },
      { controls: { continuous: false }, inputs: { device: S, write: 5, writeTrigger: true }, t: 2.3 },
      { inputs: { device: S, write: 5, writeTrigger: false }, t: 2.4, net: [{ bleDrop: 'dev-s' }] },
      { inputs: { device: S }, t: 2.5 },
      { inputs: { device: S }, t: 2.6 },
      { inputs: { device: S }, t: 4 },
      { inputs: { device: S }, t: 4.1, net: [note(BATT, [49])] },
    ]),
    // The profiles' parsers on reads (a sub-zero temperature, humidity, pressure, a name with a
    // BOM, the chest), then on notifications (cycling with and without the wheel,
    // running subscribed as float64: a full packet, then a 4-byte one its handler can't read as a
    // float64, dropped), 2 s apart for each subscribe.
    story([
      { controls: { characteristicUUID: TEMP, enableNotifications: false }, net: [sensor], inputs: { device: S }, t: 1 },
      { inputs: { device: S, read: true }, t: 1.1 },
      { controls: { characteristicUUID: HUM }, inputs: { device: S, read: false }, t: 1.2 },
      { inputs: { device: S, read: true }, t: 1.3 },
      { controls: { characteristicUUID: PRES }, inputs: { device: S, read: false }, t: 1.4 },
      { inputs: { device: S, read: true }, t: 1.5 },
      { controls: { characteristicUUID: MAKER }, inputs: { device: S, read: false }, t: 1.6 },
      { inputs: { device: S, read: true }, t: 1.7 },
      { controls: { characteristicUUID: BODY }, inputs: { device: S, read: false }, t: 1.8 },
      { inputs: { device: S, read: true }, t: 1.9 },
      { inputs: { device: S, read: false }, t: 2 },
      { controls: { characteristicUUID: CSC, enableNotifications: true }, inputs: { device: S }, t: 2.1 },
      { inputs: { device: S }, t: 2.2, net: [note(CSC, [0x03, 0xe8, 0x03, 0, 0, 0, 8, 0x32, 0, 0, 4])] },
      { inputs: { device: S }, t: 2.3, net: [note(CSC, [0x02, 0x33, 0x00, 0x00, 0x05])] },
      { controls: { characteristicUUID: RSC, dataFormat: 'float64' }, inputs: { device: S }, t: 2.4 },
      { inputs: { device: S }, t: 4.4 },
      { inputs: { device: S }, t: 4.5, net: [note(RSC, [0x07, 0x00, 0x03, 180, 0x64, 0x00, 0x10, 0x27, 0, 0])] },
      { inputs: { device: S }, t: 4.6, net: [note(RSC, [0x00, 0x80, 0x02, 170])] },
    ]),
    // Writes, each in a format: raw (300 wraps to 44), uint8 -1, int8 200, uint16, int16, uint32,
    // int32, float32, float64, utf8 of a number, a string, true, [7], [1, 2], null, an object;
    // nothing when the data is unwired; a write-without-response-only characteristic; one that
    // can't be written; the device refusing; a read and a write in one frame.
    story([
      { controls: { characteristicUUID: RX, enableNotifications: false }, net: [sensor], inputs: { device: S }, t: 1 },
      { inputs: { device: S, write: 300, writeTrigger: true }, t: 1.1 },
      ...([
        ['uint8', -1], ['int8', 200], ['uint16', 513], ['int16', -2], ['uint32', 4294967295], ['int32', -1],
        ['float32', 1.5], ['float64', 0.1], ['utf8', 7], ['raw', 'hé'], ['raw', true], ['raw', [7]], ['raw', [1, 2]],
        ['raw', null], ['raw', { a: 1 }],
      ] as Array<[string, unknown]>).flatMap(([dataFormat, write], i): F[] => [
        { controls: { dataFormat }, inputs: { device: S, write, writeTrigger: false }, t: 1.2 + i * 0.2 },
        { inputs: { device: S, write, writeTrigger: true }, t: 1.3 + i * 0.2 },
      ]),
      { inputs: { device: S, writeTrigger: false }, t: 5 },
      { inputs: { device: S, writeTrigger: true }, t: 5.1 },
      { controls: { characteristicUUID: CMD }, inputs: { device: S, write: 'go', writeTrigger: false }, t: 5.2 },
      { inputs: { device: S, write: 'go', writeTrigger: true }, t: 5.3 },
      { controls: { characteristicUUID: TX }, inputs: { device: S, write: 'go', writeTrigger: false }, t: 5.4 },
      { inputs: { device: S, write: 'go', writeTrigger: true }, t: 5.5 },
      { controls: { characteristicUUID: RX }, inputs: { device: S, write: 'go', writeTrigger: false }, t: 5.6, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { inputs: { device: S, write: 'go', writeTrigger: true }, t: 5.7 },
      { controls: { characteristicUUID: CTL }, inputs: { device: S, write: 'go', writeTrigger: false }, t: 5.8, net: [{ bleFail: 'write', error: null }] },
      { inputs: { device: S, write: 'go', writeTrigger: true, read: true }, t: 5.9 },
      { inputs: { device: S }, t: 6 },
    ]),
    // A bound device id, granted on an earlier visit: found, connected, subscribed; a notification
    // decoded as UTF-8 (the profile's raw bytes all the same), then as uint32 from two bytes (the
    // handler throws: dropped); a characteristic the device lacks (subscribe and read both fail); a body location the profile doesn't name;
    // another id, not granted; a wired device whose connect fails, tried again 2 s on; a
    // falsy and a numeric bound id.
    story([
      { controls: { deviceId: 'dev-u', characteristicUUID: TX }, net: [uart, sensor], t: 1 },
      { t: 1.1 },
      { t: 1.2, net: [{ bleNotify: 'dev-u', char: TX, bytes: [104, 105] }], controls: { dataFormat: 'utf8' } },
      { t: 1.3, net: [{ bleNotify: 'dev-u', char: TX, bytes: [1, 2] }], controls: { dataFormat: 'uint32' } },
      { t: 1.4, inputs: { read: true } },
      { t: 1.5, controls: { characteristicUUID: MISSING, dataFormat: 'auto' } },
      { t: 1.6, inputs: { read: true } },
      { t: 1.7 },
      { t: 1.75, controls: { characteristicUUID: BODY }, inputs: { read: true } },
      { t: 1.8, controls: { deviceId: 'dev-nope' } },
      { t: 1.9, controls: { deviceId: '' }, inputs: { device: S }, net: [{ bleFail: 'connect', error: ['NetworkError', 'Connection failed for unknown reason.'] }] },
      { t: 2, inputs: { device: S } },
      { t: 3.9, inputs: { device: S }, net: [{ bleFail: 'connect', error: null }] },
      { t: 4, inputs: { device: S } },
      // Unwired: a falsy bound id is no binding; a number never matches a device.
      { t: 4.1, controls: { deviceId: 0 } },
      { t: 4.2, controls: { deviceId: 7 }, net: [{ bleDevice: { id: '7', name: 'Seven', granted: true, services: [] } }] },
      { t: 4.3 },
    ]),
    // A slow link, each GATT operation taking 20 ms. The connect and discovery run off the frame,
    // a step a frame ('connecting' meanwhile); subscribing and writing are awaited, so they hold
    // the frame. A read set going in one frame lands while the next frame's write holds it, and
    // reaches the outputs there. A read in flight when the link drops fails when it lands; the
    // node connects again 2 s after its last try.
    story([
      { controls: { characteristicUUID: CTL }, net: [slow, { bleLatency: 20 }], t: 1 },
      { inputs: { device: L }, t: 1.1 },
      { inputs: { device: L }, t: 1.2 },
      { inputs: { device: L }, t: 1.3 },
      { inputs: { device: L }, t: 1.4 },
      { inputs: { device: L }, t: 1.5, net: [{ bleNotify: 'dev-l', char: CTL, bytes: [7] }] },
      { inputs: { device: L, read: true }, t: 1.6 },
      { inputs: { device: L, read: false, write: 'go', writeTrigger: true }, t: 1.61 },
      { inputs: { device: L, write: 'go', writeTrigger: false }, t: 1.7 },
      { inputs: { device: L, read: true }, t: 1.8 },
      { inputs: { device: L, read: false }, t: 1.81, net: [{ bleDrop: 'dev-l' }] },
      { inputs: { device: L }, t: 1.9 },
      { inputs: { device: L }, t: 3.1 },
      { inputs: { device: L }, t: 3.2 },
      { inputs: { device: L }, t: 3.3 },
      { inputs: { device: L }, t: 3.4 },
    ]),
    // The panel's Read button: one read; none with no characteristic chosen, and not twice with the
    // wire's trigger in the same frame.
    story([
      { controls: { enableNotifications: false }, net: [sensor], inputs: { device: S }, t: 1 },
      { inputs: { device: S }, t: 1.1, action: 'read' },
      { controls: { characteristicUUID: TEMP }, inputs: { device: S }, t: 1.2 },
      { inputs: { device: S }, t: 1.3, action: 'read' },
      { inputs: { device: S }, t: 1.4 },
      { controls: { characteristicUUID: HUM }, inputs: { device: S, read: true }, t: 1.5, action: 'read' },
      { inputs: { device: S, read: true }, t: 1.6 },
    ]),
  ],
})
