/** Muse EEG against a stand-in MuseAdapter: connecting, what it outputs, and what it frees. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MuseSnapshot } from '@/services/ble/muse/museSignal'

interface FakeMuse {
  config: Record<string, unknown>
  thresholds: [number, number]
  status: string
  connects: number
  connectError: Error | null
  snapshot: MuseSnapshot
  blinks: number
  clenches: number
  samples: Float32Array[]
  takes: number
  disposed: boolean
}
const h = vi.hoisted(() => ({ muses: [] as FakeMuse[] }))
vi.mock('@latch/engine-ts/services/connections/adapters/MuseAdapter', () => ({
  MuseAdapter: class {
    status = 'idle'
    connects = 0
    connectError: Error | null = null
    snapshot = null as unknown as MuseSnapshot
    blinks = 0
    clenches = 0
    samples: Float32Array[] = [new Float32Array(0), new Float32Array(0), new Float32Array(0), new Float32Array(0)]
    takes = 0
    disposed = false
    thresholds: [number, number]
    constructor(
      _id: string,
      public config: Record<string, unknown>,
      blink: number,
      clench: number
    ) {
      this.thresholds = [blink, clench]
      h.muses.push(this as unknown as FakeMuse)
    }
    setThresholds(blink: number, clench: number) {
      this.thresholds = [blink, clench]
    }
    canConnect() {
      return ['idle', 'disconnected', 'error'].includes(this.status)
    }
    async connect() {
      this.connects++
      await Promise.resolve() // a GATT connect is never done within the frame that asked
      if (this.connectError) {
        this.status = 'error'
        throw this.connectError
      }
      this.status = 'connected'
    }
    getSnapshot() {
      return this.snapshot
    }
    takeBlink() {
      return this.blinks > 0 && this.blinks-- > 0
    }
    takeClench() {
      return this.clenches > 0 && this.clenches-- > 0
    }
    takeSamples() {
      this.takes++
      const out = this.samples
      this.samples = out.map(() => new Float32Array(0))
      return out
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/connectivity/muse-eeg'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its adapter is a mock of its own, not the scripted network: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 100_000
const flush = () => new Promise((r) => setTimeout(r, 0))
const frame = (controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'muse', controls: { deviceId: 'm-1', ...controls } })
const bands = (d: number, t: number, a: number, b: number, g: number) => ({
  delta: d,
  theta: t,
  alpha: a,
  beta: b,
  gamma: g,
})
const snapshot = (): MuseSnapshot => ({
  channels: { TP9: 1, AF7: 2, AF8: 3, TP10: 4 },
  bands: bands(10, 20, 30, 20, 20),
  perChannel: {
    TP9: bands(1, 1, 1, 1, 1),
    AF7: bands(2, 0, 0, 0, 2),
    AF8: bands(0, 0, 0, 0, 0),
    TP10: bands(5, 5, 0, 0, 0),
  },
  contact: { TP9: 1, AF7: 0.5, AF8: 0, TP10: 1 },
  focus: 0.67,
  calm: 1.5,
  battery: 81,
})
/** Connected, with a snapshot to read. */
async function connected(controls: Record<string, unknown> = {}) {
  await frame(controls)
  await flush()
  const m = h.muses[h.muses.length - 1]
  m.snapshot = snapshot()
  return m
}

beforeEach(() => {
  resetNodeState()
  h.muses.length = 0
  now = 100_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (navigator as unknown as Record<string, unknown>).bluetooth
})

describe('muse-eeg (Muse EEG)', () => {
  it('asks for a headband with none paired', async () => {
    const out = await frame({ deviceId: '' })
    expect([out.get('_status'), out.get('alpha'), out.get('battery')]).toEqual([
      'no device',
      0,
      null,
    ])
    expect(h.muses).toEqual([])
  })

  it('connects to the paired headband by itself, and tries again every 2 s at most', async () => {
    await frame({ preset: 'p21', blinkThreshold: 150, clenchThreshold: 4 })
    const m = h.muses[0]
    expect([
      m.config.deviceId,
      m.config.preset,
      m.config.autoReconnect,
      m.thresholds,
      m.connects,
    ]).toEqual(['m-1', 'p21', false, [150, 4], 1])
    m.status = 'error'
    m.connectError = new Error('Device out of range')
    now += 1000
    await frame({ preset: 'p21' })
    expect(m.connects).toBe(1)
    now += 1000
    await frame({ preset: 'p21' })
    await flush()
    const out = await frame({ preset: 'p21' })
    expect([m.connects, out.get('_status'), out.get('_error')]).toEqual([
      2,
      'error',
      'Device out of range',
    ])
  })

  it('outputs the channels, bands, indices, contact and battery, and each blink and clench once', async () => {
    const m = await connected()
    m.blinks = 1
    const out = await frame()
    expect([
      out.get('TP9'),
      out.get('TP10'),
      out.get('alpha'),
      out.get('focus'),
      out.get('calm'),
      out.get('battery'),
    ]).toEqual([1, 4, 30, 0.67, 1.5, 81])
    expect([out.get('contact'), out.get('_status'), out.get('blink'), out.get('clench')]).toEqual([
      m.snapshot.contact,
      'connected',
      true,
      false,
    ])
    expect((await frame()).get('blink')).toBe(false)
  })

  it('EEG carries every sample since the last frame, as a block a classifier can read', async () => {
    const m = await connected()
    m.samples = [0, 1, 2, 3].map((c) => Float32Array.from([c, c + 10, c + 20]))
    const block = (await frame()).get('eeg') as { kind: string; fs: number; channels: string[]; data: Float32Array[] }
    expect([block.kind, block.fs, block.channels]).toEqual(['eeg', 256, ['TP9', 'AF7', 'AF8', 'TP10']])
    expect(block.data.map((d) => Array.from(d))).toEqual([[0, 10, 20], [1, 11, 21], [2, 12, 22], [3, 13, 23]])
    expect(((await frame()).get('eeg') as { data: Float32Array[] }).data[0].length).toBe(0) // taken
  })

  it('not connected, EEG is null and samples from a dropped link are thrown away', async () => {
    const m = await connected()
    m.status = 'disconnected'
    m.samples = [Float32Array.from([1]), Float32Array.from([1]), Float32Array.from([1]), Float32Array.from([1])]
    const out = await frame()
    expect(out.get('eeg')).toBeNull()
    expect(m.samples[0].length).toBe(0)
  })

  it('Relative bands are shares of the total, per electrode too', async () => {
    await connected({ bandMode: 'relative' })
    const out = await frame({ bandMode: 'relative' })
    expect([out.get('delta'), out.get('alpha')]).toEqual([0.1, 0.3])
    const per = (out.get('_snapshot') as MuseSnapshot).perChannel
    expect([per.AF7.delta, per.AF8.delta, per.TP10.theta]).toEqual([0.5, 0, 0.5])
  })

  it('threshold edits reach the headband without reconnecting; another preset reconnects', async () => {
    const m = await connected()
    await frame({ blinkThreshold: 200, clenchThreshold: 6 })
    expect([m.thresholds, h.muses.length]).toEqual([[200, 6], 1])
    await frame({ preset: 'p63' })
    expect([m.disposed, h.muses.length, h.muses[1].config.preset]).toEqual([true, 2, 'p63'])
  })

  it('dropped, it reads idle, and a blink from its last moment is not kept for the reconnect', async () => {
    const m = await connected()
    m.status = 'disconnected'
    m.blinks = 1
    const out = await frame()
    expect([out.get('alpha'), out.get('blink'), m.blinks]).toEqual([0, false, 0])
  })

  it('a drop after a good connection does not show an old connect error', async () => {
    await frame()
    const m = h.muses[0]
    m.status = 'error'
    m.connectError = new Error('Device out of range')
    now += 2000
    await frame()
    await flush()
    m.connectError = null
    now += 2000
    await frame()
    await flush()
    m.snapshot = snapshot()
    expect((await frame()).get('_status')).toBe('connected')
    m.status = 'disconnected' // the headband switched off
    expect((await frame()).get('_error')).toBe(null)
  })

  it('unpairing or Stop lets go of the headband', async () => {
    const m = await connected()
    await frame({ deviceId: '' })
    expect(m.disposed).toBe(true)
    const again = await connected()
    resetNodeState()
    expect(again.disposed).toBe(true)
  })
})
