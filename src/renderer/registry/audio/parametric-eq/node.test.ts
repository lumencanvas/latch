import { describe, it, expect, vi, beforeEach } from 'vitest'

type Band = {
  options: Record<string, unknown>
  frequency: { value: number }
  Q: { value: number }
  gain: { value: number }
  connect: ReturnType<typeof vi.fn>
  disposed: boolean
}
const h = vi.hoisted(() => ({ bands: [] as Band[] }))
vi.mock('tone', () => ({
  Filter: class {
    options: Record<string, unknown>
    frequency: { value: number }
    Q: { value: number }
    gain: { value: number }
    connect = vi.fn()
    disconnect = vi.fn()
    disposed = false
    constructor(o: { frequency: number; Q: number; gain: number }) {
      this.options = o
      this.frequency = { value: o.frequency }
      this.Q = { value: o.Q }
      this.gain = { value: o.gain }
      h.bands.push(this as unknown as Band)
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/audio/parametric-eq'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const src = () => ({ connect: vi.fn(), disconnect: vi.fn() })
const eq = (audio: unknown, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'eq', inputs: { audio }, controls })

beforeEach(() => {
  resetNodeState()
  h.bands = []
})

describe('parametric-eq (Parametric EQ)', () => {
  it('chains three peaking bands, low to high, and outputs the last', async () => {
    const a = src()
    const out = await eq(a)
    const [b1, b2, b3] = h.bands
    expect(h.bands.map((b) => [b.options.type, b.options.frequency])).toEqual([
      ['peaking', 200],
      ['peaking', 1000],
      ['peaking', 5000],
    ])
    expect(a.connect).toHaveBeenCalledWith(b1)
    expect(b1.connect).toHaveBeenCalledWith(b2)
    expect(b2.connect).toHaveBeenCalledWith(b3)
    expect(out.get('audio')).toBe(b3)
  })

  it('sets each band from its own controls as they change', async () => {
    const a = src()
    await eq(a)
    await eq(a, {
      freq1: 120,
      gain1: 4,
      q1: 0.7,
      freq2: 900,
      gain2: -3,
      q2: 2,
      freq3: 8000,
      gain3: 6,
      q3: 1.5,
    })
    expect(h.bands.map((b) => [b.frequency.value, b.gain.value, b.Q.value])).toEqual([
      [120, 4, 0.7],
      [900, -3, 2],
      [8000, 6, 1.5],
    ])
    expect(h.bands).toHaveLength(3) // not rebuilt
  })

  it('moves to a new source, letting go of the old one', async () => {
    const a = src()
    const b = src()
    await eq(a)
    await eq(a)
    expect(a.connect).toHaveBeenCalledTimes(1)
    await eq(b)
    expect(a.disconnect).toHaveBeenCalledWith(h.bands[0])
    expect(b.connect).toHaveBeenCalledWith(h.bands[0])
  })

  it('outputs nothing with nothing to filter, and frees its bands on Stop', async () => {
    expect((await eq(null)).get('audio')).toBe(null)
    expect(h.bands).toHaveLength(0)
    await eq(src())
    resetNodeState()
    expect(h.bands.every((b) => b.disposed)).toBe(true)
  })
})
