/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const UART = '0000ffe0-0000-1000-8000-00805f9b34fb'
const HRM = '0000180d-0000-1000-8000-00805f9b34fb'
const uart: NetEvent = { bleDevice: { id: 'dev-uart', name: 'HM-10', services: [{ uuid: UART, characteristics: [] }] } }
const strap: NetEvent = { bleDevice: { id: 'dev-hrm', name: 'Polar H10', services: [{ uuid: HRM, characteristics: [] }] } }
const remembered: NetEvent = { bleDevice: { id: 'dev-old', name: 'Old Friend', services: [], granted: true } }

const frames = (list: Array<Omit<Step, 'inputs'> & { inputs?: Step['inputs'] }>): Step[] => list.map((f) => ({ inputs: {}, ...f }))
const any = { serviceFilter: 'any', customServiceUUID: '', nameFilter: '', deviceId: '' }

export default defineVectors({
  net: [
    // Scan on the trigger's rising edge: any device; cancelled (the last device kept); a standard
    // service from the list (Chrome refuses a bare '180d'); a custom service with a name prefix;
    // a name prefix alone; the chooser failing.
    frames([
      { controls: any, net: [uart, strap, { blePick: 'dev-uart' }], inputs: { trigger: false } },
      { controls: any, inputs: { trigger: true } },
      { controls: any, inputs: { trigger: true } },
      { controls: any, inputs: { trigger: 0 } },
      { controls: any, inputs: { trigger: 1 }, net: [{ blePick: null }] },
      { controls: { ...any, serviceFilter: '180d' }, inputs: { trigger: false } },
      { controls: { ...any, serviceFilter: '180d' }, inputs: { trigger: true }, net: [{ blePick: 'dev-hrm' }] },
      { controls: { ...any, serviceFilter: '---standard' }, inputs: { trigger: false } },
      { controls: { ...any, serviceFilter: '---standard' }, inputs: { trigger: true } },
      { controls: { ...any, serviceFilter: 'custom', customServiceUUID: HRM, nameFilter: 'Polar' }, inputs: { trigger: false } },
      { controls: { ...any, serviceFilter: 'custom', customServiceUUID: HRM, nameFilter: 'Polar' }, inputs: { trigger: true } },
      { controls: { ...any, serviceFilter: 'custom', nameFilter: 'HM' }, inputs: { trigger: false }, net: [{ blePick: 'dev-uart' }] },
      { controls: { ...any, serviceFilter: 'custom', nameFilter: 'HM' }, inputs: { trigger: true } },
      { controls: any, inputs: { trigger: false }, net: [{ bleFail: 'request', error: ['SecurityError', 'Origin is not allowed to access the service.'] }] },
      { controls: any, inputs: { trigger: true } },
    ]),
    // A bound device: not granted yet (asked again every 2 s, by Date.now); granted by a scan, then
    // found at once; another id (forgotten, waiting again); one granted on an earlier visit, found
    // through getDevices(); unbound.
    frames([
      { controls: { ...any, deviceId: 'dev-hrm' }, net: [uart, strap, remembered, { blePick: 'dev-hrm' }], t: 1 },
      { controls: { ...any, deviceId: 'dev-hrm' }, t: 2 },
      { controls: { ...any, deviceId: 'dev-hrm' }, t: 2.999 },
      { controls: { ...any, deviceId: 'dev-hrm' }, t: 3 },
      { controls: { ...any, deviceId: 'dev-hrm' }, t: 3.5, inputs: { trigger: true } },
      { controls: { ...any, deviceId: 'dev-hrm' }, t: 5.5 },
      { controls: { ...any, deviceId: 'dev-uart' }, t: 5.6 },
      { controls: { ...any, deviceId: 'dev-old' }, t: 5.7 },
      { controls: { ...any, deviceId: 'dev-old' }, t: 8 },
      { controls: any, t: 8.1 },
      { controls: any, t: 8.2, inputs: { trigger: true }, net: [{ blePick: 'dev-uart' }] },
      // A falsy id binds nothing; a number never matches, even a device whose id reads the same.
      { controls: { ...any, deviceId: 0 }, t: 8.3 },
      { controls: { ...any, deviceId: 7 }, t: 8.4, net: [{ bleDevice: { id: '7', name: 'Seven', granted: true, services: [] } }] },
      { controls: { ...any, deviceId: 7 }, t: 8.5 },
    ]),
  ],
})
