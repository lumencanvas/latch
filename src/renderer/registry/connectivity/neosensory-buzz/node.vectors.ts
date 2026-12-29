/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const nus = (n: string) => `6e40000${n}-b5a3-f393-e0a9-e50e24dcca9e`
const sig = (n: string) => `0000${n}-0000-1000-8000-00805f9b34fb`
const band = (id: string, services: Array<{ uuid: string; characteristics: Array<{ uuid: string; properties: string[] }> }>): NetEvent => ({
  bleDevice: { id, name: 'Buzz', granted: true, services },
})
const nusBand = (id: string) => band(id, [
  { uuid: sig('180f'), characteristics: [{ uuid: sig('2a19'), properties: ['read', 'notify'] }] },
  { uuid: nus('1'), characteristics: [{ uuid: nus('2'), properties: ['write', 'writeWithoutResponse'] }, { uuid: nus('3'), properties: ['notify'] }] },
])
const buzz = nusBand('buzz')
const seven: NetEvent = { bleDevice: { id: '7', name: 'Seven', granted: true, services: [] } }
// No Nordic UART: a write-only characteristic elsewhere is used instead; nothing to notify.
const other = band('other', [{ uuid: sig('1815'), characteristics: [{ uuid: sig('2a56'), properties: ['write'] }] }])
const mute = band('mute', [{ uuid: sig('180f'), characteristics: [{ uuid: sig('2a19'), properties: ['read'] }] }])
const say = (id: string, text: string): NetEvent => ({ bleNotify: id, char: nus('3'), bytes: [...new TextEncoder().encode(text)] })

type F = Omit<Step, 'inputs' | 'controls'> & { inputs?: Step['inputs']; controls?: Record<string, unknown> }
const base = { deviceId: 'buzz', minIntensity: 0.12, maxIntensity: 1, closedLoop: false }
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = base
  return list.map((f) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: f.inputs ?? {}, controls }
  })
}

export default defineVectors({
  net: [
    // Paired on an earlier visit: connected, subscribed, the four init commands one frame apart
    // (30 ms sleeps), then the battery asked for (a frame 10 ms in does nothing). Motors on change only (a frame repeated isn't
    // sent), from separate inputs and from a list (scaled by Intensity; -0, '', true and [0.25] read as
    // Number() reads them, -0 as 0), paced to 32 ms (a change 20 ms after a send waits); a pulse
    // (held, then over after 180 ms); the LED (once per colour; a bad colour sends nothing);
    // battery and button JSON split across notifications; the link drops and is tried again 2 s
    // after the last try; the device unbound: motors stopped, the link let go.
    story([
      { net: [buzz], t: 1 },
      { t: 1.01 },
      { t: 1.1 },
      { t: 1.2 },
      { t: 1.3 },
      { t: 1.4 },
      { t: 1.5, inputs: { motor1: 0.5, motor3: '0.25' } },
      { t: 1.6, inputs: { motor1: 0.5, motor3: '0.25' }, net: [say('buzz', '{"batt')] },
      { t: 1.7, inputs: { motors: [1, '0.5', null, 2], intensity: 0.5 }, net: [say('buzz', 'ery_soc": 87.4}{"x":"}"}')] },
      { t: 1.75, inputs: { motors: [-0, '', true, [0.25]] } },
      { t: 1.8, inputs: { pulse: true, intensity: 0.5 } },
      { t: 1.9, inputs: { pulse: true, intensity: 0.5 } },
      { t: 2, inputs: { pulse: false, intensity: 0.5 } },
      { t: 2.1, inputs: { led: '#f80' } },
      { t: 2.2, inputs: { led: '#f80', pulse: 1, intensity: 0 } },
      { t: 2.21, inputs: { led: 'zz', motor2: 1 }, net: [say('buzz', '{"button":1}{"buttons":0}{"battery":{"percentage":101}}')] },
      { t: 2.22, inputs: { led: 'zz', motor2: 1, intensity: 0.5 } },
      { t: 2.3, inputs: { led: 'zz', motor2: 1 } },
      { t: 2.4, inputs: { motor2: 1 }, net: [{ bleDrop: 'buzz' }] },
      { t: 2.5, inputs: { motor2: 1 } },
      { t: 3, inputs: { motor2: 1 } },
      { t: 3.1, inputs: { motor2: 1 } },
      { t: 3.2, inputs: { motor2: 1 } },
      { t: 3.3, inputs: { motor2: 1 } },
      { t: 3.4, inputs: { motor2: 1 } },
      { t: 3.5, inputs: { motor2: 1 }, controls: { deviceId: '' } },
      { t: 3.6, inputs: { motor2: 1 } },
    ]),
    // Not paired (asked again 2 s on); closed-loop and a narrower byte range on a band without
    // the Nordic UART (another write characteristic, nothing to notify); one with nothing to
    // write to; a write the band refuses during init; falsy and numeric ids.
    story([
      { net: [buzz, other, mute], controls: { deviceId: 'ghost' }, t: 1 },
      { t: 1.1 },
      { t: 3 },
      { t: 3.1, controls: { deviceId: 'other', closedLoop: true, minIntensity: 0.5, maxIntensity: 0.8 } },
      { t: 3.2 },
      { t: 3.3 },
      { t: 3.4 },
      { t: 3.5, inputs: { motor4: 0.5 } },
      { t: 3.6, inputs: { motor4: 1e-9 } },
      { t: 3.7, controls: { deviceId: 'mute', closedLoop: false } },
      { t: 3.8 },
      { t: 6, controls: { deviceId: 'buzz' }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { t: 6.1 },
      // A falsy id is no device; a number is never paired, even with a device whose id reads the same.
      { t: 6.2, controls: { deviceId: 0 } },
      { t: 6.3, controls: { deviceId: 7 }, net: [seven] },
      { t: 6.4 },
    ]),
    // Mid-init, closed-loop: swapped to another band after two commands (the first stops where it
    // is), unbound in the last sleep (whatever it would still send goes to a dead adapter), bound
    // again and the link dropped during init (not noticed until the next command fails).
    story([
      { net: [buzz, nusBand('buzz2')], controls: { closedLoop: true }, t: 1 },
      { t: 1.1 },
      { t: 1.2, controls: { deviceId: 'buzz2' } },
      { t: 1.3 },
      { t: 1.4 },
      { t: 1.5, controls: { deviceId: '' } },
      { t: 1.6 },
      { t: 1.7 },
      { t: 1.8, controls: { deviceId: 'buzz' } },
      { t: 1.9, net: [{ bleDrop: 'buzz' }] },
      { t: 2 },
      { t: 2.1 },
      { t: 3.8 },
      { t: 3.9 },
    ]),
    // A slow link, each GATT operation taking 10 ms: the connect runs off the frame a step a
    // frame (the link, services, each one's characteristics, notifications, each init command
    // and its 30 ms sleep, the battery), 'connecting' meanwhile. Then 100 ms: sends overlap in
    // flight and settle in order; one refused when it lands shows its error until the next gets
    // through; a frame that changes nothing settles at once.
    story([
      { net: [buzz, { bleLatency: 10 }], t: 1 },
      { t: 1.05 },
      { t: 1.1 },
      { t: 1.15 },
      { t: 1.2 },
      { t: 1.25 },
      { t: 1.3 },
      { t: 1.35 },
      { t: 1.4 },
      { t: 1.45 },
      { t: 1.5 },
      { t: 1.55 },
      { t: 1.6 },
      { t: 1.65 },
      { t: 1.7 },
      { t: 1.75 },
      { t: 1.8 },
      { t: 1.9, inputs: { motor1: 0.5 }, net: [{ bleLatency: 100 }] },
      { t: 1.95, inputs: { motor1: 0.6 } },
      { t: 2, inputs: { motor1: 0.7 }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { t: 2.05, inputs: { motor1: 0.8 }, net: [{ bleFail: 'write', error: null }] },
      { t: 2.1, inputs: { motor1: 0.8 } },
      { t: 2.15, inputs: { motor1: 0.8 } },
      { t: 2.2, inputs: { motor1: 0.8 } },
    ]),
    // On a slow link, the band drops mid-init: the init write in flight fails when it lands, and
    // the connect with it (tried again 2 s after the last try). Unbound during an init sleep: the
    // link let go at once; the chain wakes to a disposed adapter and stops there.
    story([
      { net: [buzz, { bleLatency: 10 }], t: 1 },
      { t: 1.05 },
      { t: 1.1 },
      { t: 1.15 },
      { t: 1.2 },
      { t: 1.25 },
      { t: 1.255, net: [{ bleDrop: 'buzz' }] },
      { t: 1.3 },
      { t: 3 },
      { t: 3.05 },
      { t: 3.1 },
      { t: 3.15 },
      { t: 3.2 },
      { t: 3.25 },
      { t: 3.3 },
      { t: 3.31, controls: { deviceId: '' } },
      { t: 3.4 },
      { t: 3.5 },
    ]),
    // The panel's Test button: a tap once connected; pressed with no band, nothing (it isn't kept).
    story([
      { controls: { deviceId: '' }, net: [buzz], t: 1, action: 'test' },
      { controls: { deviceId: 'buzz' }, t: 1.1 },
      ...Array.from({ length: 8 }, (_, i) => ({ t: 1.14 + i * 0.04 })),
      { t: 1.5, action: 'test' },
      { t: 1.55 },
      { t: 1.75 },
      { t: 1.8, inputs: { pulse: 1 }, action: 'test' },
      { t: 2.1, inputs: { pulse: 1 } },
    ]),
  ],
})
