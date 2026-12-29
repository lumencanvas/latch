/** Audio Analyzer's executor against stand-in Tone FFT and Meter nodes (the maths is in node.test.ts). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  ffts: [] as Array<{ size: number; smoothing: number; disposed: boolean }>,
  meters: [] as Array<{ disposed: boolean }>,
  bins: new Float32Array(256).fill(-100),
  level: -12 as number | number[],
  rate: 48000,
}))
vi.mock('tone', async (orig) => {
  class FFT {
    smoothing = 0.8
    disposed = false
    context = { sampleRate: h.rate }
    constructor(public size: number) {
      h.ffts.push(this)
    }
    getValue() {
      return h.bins
    }
    dispose() {
      this.disposed = true
    }
  }
  class Meter {
    disposed = false
    constructor() {
      h.meters.push(this)
    }
    getValue() {
      return h.level
    }
    dispose() {
      this.disposed = true
    }
  }
  return { ...(await orig<typeof import('tone')>()), FFT, Meter }
})

import spec from '@latch/engine-ts/nodes/audio/audio-analyzer'
import { migrate } from './node'
import { presetPatch, presetValues } from '@/utils/presets'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const source = () => ({ connect: vi.fn(), disconnect: vi.fn(), dispose: vi.fn() })
const frame = (audio: unknown, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'an', inputs: audio ? { audio } : {}, controls })
let now = 0

beforeEach(() => {
  resetNodeState()
  h.ffts.length = 0
  h.meters.length = 0
  h.bins = new Float32Array(256).fill(-100)
  h.level = -12
  h.rate = 48000
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('audio-analyzer (Audio Analyzer)', () => {
  it('reads silence with nothing wired', async () => {
    const out = await frame(null)
    expect([...out.entries()]).toEqual([
      ['level', -Infinity],
      ['bass', 0],
      ['mid', 0],
      ['high', 0],
      ['spectrum', []],
    ])
    expect(h.ffts).toEqual([])
  })

  it('listens to its input once, and lets go of it for another', async () => {
    const a = source()
    await frame(a)
    await frame(a)
    expect(a.connect).toHaveBeenCalledTimes(2) // the FFT and the meter
    expect([h.ffts.length, h.ffts[0].size, h.meters.length]).toEqual([1, 256, 1])
    const b = source()
    await frame(b)
    expect(a.disconnect.mock.calls.map((c) => c[0])).toEqual([h.ffts[0], h.meters[0]])
    expect(b.connect).toHaveBeenCalledTimes(2)
  })

  it('Wide splits the spectrum into bass (first tenth), mid (to half) and high, 0–1 from −100 dB', async () => {
    const wide = { bands: 'wide' }
    h.bins.fill(-20, 0, 25)
    let out = await frame(source(), wide)
    expect([out.get('bass'), out.get('mid'), out.get('high')]).toEqual([0.8, 0, 0])
    h.bins.fill(-100).fill(-50, 25, 128)
    out = await frame(source(), wide)
    expect([out.get('bass'), out.get('mid'), out.get('high')]).toEqual([0, 0.5, 0])
    expect((out.get('spectrum') as number[]).length).toBe(32)
  })

  it('Musical, where new nodes start, splits at 250 Hz and 4 kHz, up to 16 kHz, without the 0 Hz bin', async () => {
    // 48 kHz, 256 bins: 93.75 Hz apart. Bass is bins 1–2, Mid 3–42, High 43–170.
    const bands = async (controls: Record<string, unknown> = {}) => {
      const out = await frame(source(), controls)
      return [out.get('bass'), out.get('mid'), out.get('high')].map((v) => +(v as number).toFixed(3))
    }
    h.bins.fill(-20, 1, 3)
    expect(await bands({ bands: 'music' })).toEqual([0.8, 0, 0])
    h.bins.fill(-100).fill(-20, 0, 1).fill(-50, 3, 43)
    expect(await bands({ bands: 'music' })).toEqual([0, 0.5, 0])
    h.bins.fill(-100).fill(-40, 43, 171).fill(-20, 171)
    expect(await bands({ bands: 'anything else' })).toEqual([0, 0, 0.6])
  })

  it('Musical follows the sample rate', async () => {
    h.rate = 44100 // 86 Hz apart: 258 Hz (bin 3) is Mid, 4 kHz falls between bins 46 and 47
    h.bins.fill(-50, 3, 4)
    let out = await frame(source())
    expect([out.get('bass'), +(out.get('mid') as number).toFixed(4)]).toEqual([0, +(0.5 / 44).toFixed(4)])
    resetNodeState()
    h.bins.fill(-100).fill(-50, 46, 47)
    out = await frame(source())
    expect([out.get('mid'), out.get('high')]).toEqual([0.5 / 44, 0])
  })

  it('Smoothing reaches the FFT, edits included, short of 1', async () => {
    const a = source()
    await frame(a, { smoothing: 0.6 })
    expect(h.ffts[0].smoothing).toBe(0.6)
    await frame(a, { smoothing: 1 })
    expect(h.ffts[0].smoothing).toBe(0.99)
    await frame(a, { smoothing: 'x' })
    expect(h.ffts[0].smoothing).toBe(0.8)
  })

  it('Level is the meter’s dB, followed with Attack and Release', async () => {
    const a = source()
    expect((await frame(a)).get('level')).toBe(-12)
    h.level = [-30, -40]
    expect((await frame(a)).get('level')).toBe(-30)
    h.level = -60
    await frame(a, { attack: 0.1, release: 1 })
    h.level = 0
    now = 100
    const up = (await frame(a, { attack: 0.1, release: 1 })).get('level') as number
    expect(up).toBeCloseTo(-60 + 60 * (1 - Math.exp(-1)), 5)
  })

  it('a node saved before Bands keeps the wide split; new and current data are left alone', () => {
    expect([spec.version, spec.migrate]).toEqual([2, migrate])
    expect(migrate({ smoothing: 0.85 }, 1)).toEqual({ smoothing: 0.85, bands: 'wide' })
    const current = { smoothing: 0.85 }
    expect(migrate(current, 2)).toBe(current)
    const chosen = { bands: 'music' }
    expect(migrate(chosen, 1)).toBe(chosen)
  })

  it('new nodes start Musical; a preset or node saved without Bands recalls Wide', () => {
    expect(spec.initialData?.()).toEqual({ bands: 'music' })
    // a preset saved before Bands holds only what differed from the defaults then
    expect(presetPatch(spec.definition, { name: 'old', values: { smoothing: 0.6 } }).bands).toBe('wide')
    // one saved from a new node keeps Musical
    const saved = presetValues(spec.definition, { bands: 'music', smoothing: 0.6 })
    expect(presetPatch(spec.definition, { name: 'new', values: saved }).bands).toBe('music')
  })

  it('on Stop frees its FFT and meter, and makes new ones after', async () => {
    const a = source()
    await frame(a)
    resetNodeState()
    expect([h.ffts[0].disposed, h.meters[0].disposed]).toEqual([true, true])
    await frame(a)
    expect(h.ffts.length).toBe(2)
    expect(a.connect).toHaveBeenCalledTimes(4) // listening again
  })
})
