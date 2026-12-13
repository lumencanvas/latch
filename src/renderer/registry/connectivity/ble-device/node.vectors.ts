/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const sig = (n: string) => `0000${n}-0000-1000-8000-00805f9b34fb`
const CUSTOM = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
const strap: NetEvent = {
  bleDevice: {
    id: 'dev-hrm',
    name: 'Polar H10',
    services: [
      { uuid: sig('180d'), characteristics: [{ uuid: sig('2a37'), properties: ['notify'] }, { uuid: sig('2a38'), properties: ['read'] }] },
      { uuid: sig('180f'), characteristics: [{ uuid: sig('2a19'), properties: ['read', 'notify'] }] },
      { uuid: CUSTOM, characteristics: [{ uuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', properties: ['write', 'writeWithoutResponse'] }] },
    ],
  },
}
const bare: NetEvent = { bleDevice: { id: 'dev-bare', services: [] } }
const env: NetEvent = {
  bleDevice: {
    id: 'dev-env',
    name: 'Thingy',
    services: [{ uuid: sig('181a'), characteristics: [{ uuid: sig('2a6e'), properties: ['read', 'notify'] }] }, { uuid: sig('1800'), characteristics: [] }],
  },
}
const ENV = { $bleDevice: 'dev-env' }
const HRM = { $bleDevice: 'dev-hrm' }
const BARE = { $bleDevice: 'dev-bare' }

const frames = (list: Array<Omit<Step, 'inputs'> & { inputs?: Step['inputs'] }>): Step[] => list.map((f) => ({ inputs: {}, ...f }))
const manual = { autoConnect: false, autoReconnect: true, serviceUUID: '' }

export default defineVectors({
  net: [
    // No device; a device wired, connected on the trigger's rising edge (every service listed and
    // named, a held trigger not connecting again); disconnected; connected again; the link drops
    // (reconnecting 1 s on, then connected, the services as they were); disconnect on a low
    // trigger does nothing.
    frames([
      { controls: manual, net: [strap], t: 1 },
      { controls: manual, inputs: { device: HRM, connect: false }, t: 1.1 },
      { controls: manual, inputs: { device: HRM, connect: true }, t: 1.2 },
      { controls: manual, inputs: { device: HRM, connect: true }, t: 1.3 },
      { controls: manual, inputs: { device: HRM, connect: false, disconnect: true }, t: 1.4 },
      { controls: manual, inputs: { device: HRM, disconnect: true }, t: 1.5 },
      { controls: manual, inputs: { device: HRM, connect: true, disconnect: false }, t: 1.6 },
      { controls: manual, inputs: { device: HRM }, t: 1.7, net: [{ bleDrop: 'dev-hrm' }] },
      { controls: manual, inputs: { device: HRM }, t: 2.6 },
      { controls: manual, inputs: { device: HRM }, t: 2.7 },
      { controls: manual, inputs: { device: HRM }, t: 2.8 },
      { controls: manual, inputs: { device: HRM, disconnect: false }, t: 2.9 },
      { controls: manual, inputs: { device: null }, t: 3 },
    ]),
    // Reconnects that fail, further apart each time (1, 2, 3, 4, 5 s), until the fifth: the error
    // stays; a connect by hand works again.
    frames([
      { controls: manual, net: [strap], inputs: { device: HRM, connect: true }, t: 1 },
      { controls: manual, inputs: { device: HRM }, t: 1.1, net: [{ bleFail: 'connect', error: ['NetworkError', 'Connection failed for unknown reason.'] }, { bleDrop: 'dev-hrm' }] },
      { controls: manual, inputs: { device: HRM }, t: 2.1 },
      { controls: manual, inputs: { device: HRM }, t: 4.1 },
      { controls: manual, inputs: { device: HRM, connect: true }, t: 4.2 },
      { controls: manual, inputs: { device: HRM, connect: false }, t: 7.1 },
      { controls: manual, inputs: { device: HRM }, t: 11.1 },
      { controls: manual, inputs: { device: HRM }, t: 15.5 },
      { controls: manual, inputs: { device: HRM }, t: 16.1 },
      { controls: manual, inputs: { device: HRM }, t: 30 },
      { controls: manual, inputs: { device: HRM, connect: true }, t: 30.1, net: [{ bleFail: 'connect', error: null }] },
    ]),
    // autoConnect with one service asked for (an alias, normalised): connected once, that service
    // only; one the device lacks fails the connect; a device with no services connects but can't
    // list them; the device swapped while connected: the old one let go; no reconnect when off.
    frames([
      { controls: { autoConnect: true, autoReconnect: false, serviceUUID: '0x180D' }, net: [strap, bare], inputs: { device: HRM }, t: 1 },
      { controls: { autoConnect: true, autoReconnect: false, serviceUUID: '0x180D' }, inputs: { device: HRM }, t: 1.1 },
      { controls: { autoConnect: true, autoReconnect: false, serviceUUID: '0x180D' }, inputs: { device: HRM }, t: 1.2, net: [{ bleDrop: 'dev-hrm' }] },
      { controls: { autoConnect: true, autoReconnect: false, serviceUUID: '0x180D' }, inputs: { device: HRM }, t: 3 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '181a' }, inputs: { device: HRM, connect: true }, t: 3.1 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '' }, inputs: { device: BARE, connect: false }, t: 3.2 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '' }, inputs: { device: BARE, connect: true }, t: 3.3 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '' }, inputs: { device: HRM, connect: false }, t: 3.4 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '' }, inputs: { device: HRM, connect: true }, t: 3.5 },
      { controls: { autoConnect: false, autoReconnect: false, serviceUUID: '' }, inputs: { device: BARE, connect: false }, t: 3.6 },
    ]),
    // A service asked for that the device lacks: the connect fails, and isn't retried; a device
    // whose characteristics can't be listed (and one service without any): connected, nothing
    // listed; listed when the device answers again.
    frames([
      { controls: { autoConnect: true, autoReconnect: true, serviceUUID: '181a' }, net: [strap, env], inputs: { device: HRM }, t: 1 },
      { controls: { autoConnect: true, autoReconnect: true, serviceUUID: '181a' }, inputs: { device: HRM }, t: 3 },
      { controls: { autoConnect: true, autoReconnect: true, serviceUUID: '181a' }, inputs: { device: HRM, connect: true }, t: 3.1 },
      { controls: { autoConnect: false, autoReconnect: true, serviceUUID: '' }, inputs: { device: ENV, connect: false }, t: 3.2, net: [{ bleFail: 'characteristics', error: ['NotSupportedError', 'GATT operation failed for unknown reason.'] }] },
      { controls: { autoConnect: false, autoReconnect: true, serviceUUID: '' }, inputs: { device: ENV, connect: true }, t: 3.3 },
      { controls: { autoConnect: false, autoReconnect: true, serviceUUID: '' }, inputs: { device: ENV, disconnect: true }, t: 3.4, net: [{ bleFail: 'characteristics', error: null }] },
      { controls: { autoConnect: false, autoReconnect: true, serviceUUID: '' }, inputs: { device: ENV, connect: true, disconnect: false }, t: 3.5 },
    ]),
    // A slow link, each GATT operation taking 20 ms. The executor awaits the connect and the
    // listing (services, then each one's characteristics) and the disconnect, so those hold the
    // frame. A drop's reconnect is a timer's, not awaited: its answer lands a frame later, then
    // one that fails when it lands (the next scheduled from then). A reconnect still in flight
    // when the device is swapped lands on a disposed adapter, which lets the link go.
    frames([
      { controls: manual, net: [strap, env, { bleLatency: 20 }], inputs: { device: HRM, connect: false }, t: 1 },
      { controls: manual, inputs: { device: HRM, connect: true }, t: 1.2 },
      { controls: manual, inputs: { device: HRM }, t: 1.4, net: [{ bleDrop: 'dev-hrm' }] },
      { controls: manual, inputs: { device: HRM }, t: 2.4 },
      { controls: manual, inputs: { device: HRM }, t: 2.5 },
      { controls: manual, inputs: { device: HRM, disconnect: true }, t: 2.6 },
      { controls: manual, inputs: { device: HRM, connect: true, disconnect: false }, t: 2.8 },
      { controls: manual, inputs: { device: HRM, connect: false }, t: 3, net: [{ bleDrop: 'dev-hrm' }] },
      { controls: manual, inputs: { device: HRM }, t: 4, net: [{ bleFail: 'connect', error: ['NetworkError', 'Connection failed for unknown reason.'] }] },
      { controls: manual, inputs: { device: HRM }, t: 4.1 },
      { controls: manual, inputs: { device: HRM }, t: 6.1, net: [{ bleFail: 'connect', error: null }] },
      { controls: manual, inputs: { device: ENV }, t: 6.11 },
      { controls: manual, inputs: { device: ENV }, t: 6.2 },
      { controls: manual, inputs: { device: ENV, connect: true }, t: 6.4 },
    ]),
  ],
})
