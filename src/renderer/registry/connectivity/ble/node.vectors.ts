/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

const UART = '0000ffe0-0000-1000-8000-00805f9b34fb'
const UART_IO = '0000ffe1-0000-1000-8000-00805f9b34fb'
const SIG = (alias: number) => `0000${alias.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`

/** A serial-over-BLE module: one characteristic that notifies and takes writes. */
const uart: NetEvent = {
  bleDevice: { id: 'dev-uart', name: 'HM-10', services: [{ uuid: UART, characteristics: [{ uuid: UART_IO, properties: ['read', 'notify', 'write', 'writeWithoutResponse'] }] }] },
}
/** A heart-rate strap: the measurement notifies, the control point only takes writes. */
const strap: NetEvent = {
  bleDevice: {
    id: 'dev-hrm',
    name: 'Polar H10',
    services: [{ uuid: SIG(0x180d), characteristics: [{ uuid: SIG(0x2a37), properties: ['notify'] }, { uuid: SIG(0x2a39), properties: ['write'] }] }],
  },
}
/** A device with no name. */
const nameless: NetEvent = { bleDevice: { id: 'dev-anon', services: [{ uuid: UART, characteristics: [] }] } }

const f32 = (n: number) => [...new Uint8Array(new Float32Array([n]).buffer)]
/** Frames with no inputs unless one says. */
const frames = (list: Array<Omit<Step, 'inputs'> & { inputs?: Step['inputs'] }>): Step[] => list.map((f) => ({ inputs: {}, ...f }))

export default defineVectors({
  net: [
    // Connect once per toggle; notifications as numbers (one byte, or the first four as a float),
    // text and bytes; Send on change (text, numbers clamped to a byte, a list, true; empty re-arms
    // it); a failing write; the link dropping (no retry until Connect goes off and on); off.
    frames([
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false }, net: [uart, { blePick: 'dev-uart' }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [72] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: f32(42.5) }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [0xe2, 0x9c, 0x93] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'hi' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'hi' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: '' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'hi' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 300.4 } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: [1, -2, 2.5, 300] } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: true } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: new Uint8Array([9, 8]) } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'x' }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'x' }, net: [{ bleFail: 'write', error: null }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'y' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleDrop: 'dev-uart' }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [1] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [5, 6] }], inputs: { send: 'y' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false }, inputs: { send: 'y' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [7] }] },
    ]),
    // Standard names (Web Bluetooth resolves them); the chooser cancelled, once per toggle; a
    // notify-only measurement (writing to it is refused); Send to another characteristic, found
    // again for each write; a name Chrome doesn't know; a service name it doesn't know.
    frames([
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: true }, net: [strap, { blePick: null }] },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: true } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: false } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: true }, net: [{ blePick: 'dev-hrm' }] },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: true }, net: [{ bleNotify: 'dev-hrm', char: SIG(0x2a37), bytes: [0x06, 72] }] },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: true }, inputs: { send: 1 } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_control_point', connect: true }, inputs: { send: 2 } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_beat', connect: true }, inputs: { send: 3 } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 0x2a39 as unknown as string, connect: true }, inputs: { send: 4 } },
      { controls: { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement', connect: false } },
      { controls: { serviceUUID: 'heart_beat', characteristicUUID: '', connect: true } },
      { controls: { serviceUUID: 'heart_beat', characteristicUUID: '', connect: true } },
    ]),
    // No service: nothing happens. A connect that fails; a characteristic the device lacks (still
    // connected, with the error); a device with no name; a service given as an alias number.
    frames([
      { controls: { serviceUUID: '', characteristicUUID: UART_IO, connect: true }, net: [uart, nameless, { blePick: 'dev-uart' }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleFail: 'connect', error: ['NetworkError', 'Connection failed for unknown reason.'] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false }, net: [{ bleFail: 'connect', error: null }] },
      { controls: { serviceUUID: UART, characteristicUUID: SIG(0x2a37), connect: true } },
      { controls: { serviceUUID: UART, characteristicUUID: SIG(0x2a37), connect: true }, inputs: { send: 'q' } },
      { controls: { serviceUUID: UART, characteristicUUID: '', connect: false } },
      { controls: { serviceUUID: UART, characteristicUUID: '', connect: true }, net: [{ blePick: 'dev-anon' }] },
      { controls: { serviceUUID: UART, characteristicUUID: '', connect: true }, inputs: { send: 'q' } },
      { controls: { serviceUUID: UART, characteristicUUID: '', connect: false } },
      { controls: { serviceUUID: 0xffe0 as unknown as string, characteristicUUID: UART_IO, connect: true }, net: [{ blePick: 'dev-uart' }] },
    ]),
    // A slow link, each GATT operation taking 20 ms: the executor awaits them, so its frame holds
    // for the connect and notification set-up (four round trips), and for each write (three), a
    // failing one failing when its answer lands. Then the link drops, and a fast one again.
    frames([
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false }, net: [uart, { blePick: 'dev-uart' }, { bleLatency: 20 }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleNotify: 'dev-uart', char: UART_IO, bytes: [9] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'slow' } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'fail' }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'ok' }, net: [{ bleFail: 'write', error: null }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleDrop: 'dev-uart' }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: false } },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, net: [{ bleLatency: null }] },
      { controls: { serviceUUID: UART, characteristicUUID: UART_IO, connect: true }, inputs: { send: 'fast' } },
    ]),
  ],
})
