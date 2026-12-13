/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const muse = (n: string) => `273e${n}-4c4d-454d-96be-f03bac821358`
const SERVICE = '0000fe8d-0000-1000-8000-00805f9b34fb'
const CH = { TP9: muse('0003'), AF7: muse('0004'), AF8: muse('0005'), TP10: muse('0006') }
type Ch = keyof typeof CH
const TELEMETRY = muse('000b')

const headband = (id: string, withService = true): NetEvent => ({
  bleDevice: {
    id,
    name: 'Muse-1234',
    granted: true,
    services: withService
      ? [{
          uuid: SERVICE,
          characteristics: [
            { uuid: muse('0001'), properties: ['writeWithoutResponse', 'write'] },
            ...Object.values(CH).map((uuid) => ({ uuid, properties: ['notify'] })),
            { uuid: TELEMETRY, properties: ['notify'] },
          ],
        }]
      : [{ uuid: '0000180f-0000-1000-8000-00805f9b34fb', characteristics: [{ uuid: '00002a19-0000-1000-8000-00805f9b34fb', properties: ['read'] }] }],
  },
})

// ── Synthetic EEG: 12 samples (µV) a packet, packed as the headband packs them ────────────────
const toRaw = (uv: number) => Math.max(0, Math.min(4095, Math.round(uv / 0.48828125) + 0x800))
function packet(counter: number, uv: number[]): number[] {
  const out = [(counter >> 8) & 0xff, counter & 0xff]
  for (let i = 0; i < 12; i += 2) {
    const a = toRaw(uv[i])
    const b = toRaw(uv[i + 1])
    out.push(a >> 4, ((a & 0xf) << 4) | (b >> 8), b & 0xff)
  }
  return out
}
let seed = 7
const noise = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648 - 0.5
}
const sine = (hz: number, uv: number) => (n: number) => uv * Math.sin((2 * Math.PI * hz * n) / 256)
// What each electrode reads at sample n: alpha behind the ears, theta and beta in front, a
// railing TP10 that later settles.
const signal: Record<Ch, (n: number) => number> = {
  TP9: (n) => sine(10, 20)(n) + 6 * noise(),
  AF7: (n) => sine(6, 15)(n) + sine(20, 5)(n) + 4 * noise(),
  AF8: (n) => sine(20, 10)(n) + 4 * noise(),
  TP10: () => 600 * noise(),
}
// Extra on top: a blink (frontal), a clench (EMG on the temporal pair).
const blink = (n: number, at: number) => (n >= at && n < at + 24 ? 350 * Math.sin((Math.PI * (n - at)) / 24) : 0)
const clench = (n: number, from: number, to: number) => (n >= from && n < to ? 120 * Math.sin((2 * Math.PI * 37 * n) / 256) : 0)

let counter = 100
/**
 * `packets` packets from every channel (and what to do to some): the events, channels
 * interleaved per packet as the headband sends them.
 */
function burst(id: string, packets: number, opts: { blinkAt?: number; clench?: boolean | number; skip?: [Ch, number]; late?: Ch; settle?: boolean } = {}): NetEvent[] {
  const events: NetEvent[] = []
  const held: NetEvent[] = []
  for (let p = 0; p < packets; p++) {
    const c = counter++ & 0xffff
    for (const ch of Object.keys(CH) as Ch[]) {
      if (opts.skip && opts.skip[0] === ch && opts.skip[1] === p) continue
      const uv = Array.from({ length: 12 }, (_, i) => {
        const n = c * 12 + i
        let v = signal[ch](n)
        if (ch === 'TP10' && opts.settle) v = 12 * noise()
        if ((ch === 'AF7' || ch === 'AF8') && opts.blinkAt !== undefined) v += blink(p * 12 + i, opts.blinkAt)
        // `clench` a number: from that sample of the burst on.
        if ((ch === 'TP9' || ch === 'TP10') && opts.clench !== undefined && opts.clench !== false) v += clench(p * 12 + i, opts.clench === true ? 0 : opts.clench, Infinity)
        return v
      })
      const e: NetEvent = { bleNotify: id, char: CH[ch], bytes: packet(c, uv) }
      if (opts.late === ch) held.push(e)
      else events.push(e)
    }
  }
  return [...events, ...held]
}
const telemetry = (id: string, mv: number): NetEvent => ({ bleNotify: id, char: TELEMETRY, bytes: [0, 1, (mv >> 8) & 0xff, mv & 0xff, 0, 0] })

type F = Omit<Step, 'inputs' | 'controls'> & { inputs?: Step['inputs']; controls?: Record<string, unknown> }
const base = { deviceId: 'muse', preset: 'p50', blinkThreshold: 110, clenchThreshold: 3, bandMode: 'absolute' }
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = base
  return list.map((f) => {
    controls = { ...controls, ...f.controls }
    return { ...f, inputs: f.inputs ?? {}, controls }
  })
}

export default defineVectors({
  net: [
    // Paired: connected (five subscriptions, h / preset / s / d on the control characteristic),
    // then the stream. Below 640 samples a channel no band powers; past it, every 200 ms (each
    // other frame), absolute and relative. The aligner: a packet lost on one channel (dropped once
    // 16 newer have come), one channel behind the rest, a counter jump, a short packet. A blink
    // (once within the 300 ms refractory, again after it; a raised threshold starts the detectors afresh), a jaw
    // clench after the 1 s warm-up (not before it: one starting at sample 212 of a fresh connection is missed), a railing electrode's contact, the battery. The link drops
    // (idle, tried again 2 s on); a preset change starts again; unbound.
    story([
      { net: [headband('muse')], t: 1 },
      { t: 1.1 },
      { t: 1.2, net: [...burst('muse', 20), telemetry('muse', 40960)] },
      { t: 1.3, net: burst('muse', 20, { skip: ['AF8', 3] }) },
      { t: 1.4, net: burst('muse', 20, { late: 'TP10' }) },
      { t: 1.5, net: [...burst('muse', 6), { bleNotify: 'muse', char: CH.TP9, bytes: [1, 2, 3] }] },
      { t: 1.6, net: burst('muse', 12, { blinkAt: 30 }) },
      { t: 1.7, net: burst('muse', 12, { blinkAt: 30 }), controls: { bandMode: 'relative' } },
      { t: 1.8, net: burst('muse', 12) },
      { t: 2.1, net: burst('muse', 12, { blinkAt: 30 }) },
      { t: 2.2, net: burst('muse', 12, { clench: true }), controls: { bandMode: 'absolute' } },
      { t: 2.3, net: burst('muse', 12, { clench: true }) },
      { t: 2.6, net: burst('muse', 12, { blinkAt: 30, settle: true }), controls: { blinkThreshold: 400 } },
      { t: 2.7, net: [...burst('muse', 12, { settle: true }), telemetry('muse', 60000)], controls: { clenchThreshold: 1.5 } },
      { t: 2.8, net: (() => { counter += 500; return burst('muse', 30, { settle: true }) })() },
      { t: 2.9, net: [...burst('muse', 4), { bleDrop: 'muse' }] },
      { t: 3 },
      { t: 4.9 },
      { t: 5 },
      { t: 5.1, net: burst('muse', 20, { clench: 212 }) },
      { t: 5.2, controls: { preset: 'p21' } },
      { t: 5.3, net: burst('muse', 4) },
      { t: 5.4, controls: { deviceId: '' } },
      { t: 5.5 },
    ]),
    // Not paired (asked again 2 s on); a band without the Muse service; control writes failing
    // (h, the preset and s are let go; d fails the connect); a falsy id, a
    // subscription refused (the connect fails), a numeric id (never paired).
    story([
      { net: [headband('muse'), headband('other', false)], controls: { deviceId: 'ghost' }, t: 1 },
      { t: 1.1 },
      { t: 3 },
      { t: 3.1, controls: { deviceId: 'other' } },
      { t: 3.2 },
      { t: 3.3, controls: { deviceId: 'muse' }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { t: 3.4 },
      { t: 5.4, net: [{ bleFail: 'write', error: null }] },
      { t: 5.5 },
      { t: 5.6, controls: { deviceId: 0 } },
      { t: 5.7, controls: { deviceId: 'muse' }, net: [{ bleFail: 'notify', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      { t: 5.8 },
      { t: 5.9, controls: { deviceId: 7 }, net: [{ bleFail: 'notify', error: null }, { bleDevice: { id: '7', name: 'Seven', granted: true, services: [] } }] },
      { t: 6 },
    ]),
    // A slow link, each GATT operation taking 10 ms: the connect runs off the frame a step a
    // frame (the link, the Muse service and its characteristics, five subscriptions, h / preset /
    // s / d), 'connecting' meanwhile; then the stream. The band drops; tried again 2 s on, it
    // drops with a subscription in flight, which fails when it lands, and the connect with it.
    story([
      { net: [headband('muse'), { bleLatency: 10 }], t: 1 },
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
      { t: 1.65, net: burst('muse', 20) },
      { t: 1.7, net: burst('muse', 20) },
      { t: 1.75, net: [{ bleDrop: 'muse' }] },
      { t: 3 },
      { t: 3.05 },
      { t: 3.1 },
      { t: 3.15 },
      { t: 3.2 },
      { t: 3.205, net: [{ bleDrop: 'muse' }] },
      { t: 3.25 },
      { t: 3.3 },
    ]),
  ],
})
