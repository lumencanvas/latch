import { describe, it, expect, vi, beforeEach } from 'vitest'

type Fake = {
  kind: string
  options: Record<string, unknown>
  frequency: { value: number }
  Q: { value: number }
  distortion: number
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  disposed: boolean
}
const h = vi.hoisted(() => ({ made: [] as Fake[] }))
vi.mock('tone', () => {
  class Node {
    connect = vi.fn()
    disconnect = vi.fn()
    disposed = false
    dispose() {
      this.disposed = true
    }
  }
  return {
    Filter: class extends Node {
      kind = 'filter'
      options: { type: string; frequency: number; Q: number }
      frequency: { value: number }
      Q: { value: number }
      constructor(o: { type: string; frequency: number; Q: number }) {
        super()
        this.options = o
        this.frequency = { value: o.frequency }
        this.Q = { value: o.Q }
        h.made.push(this as unknown as Fake)
      }
    },
    Distortion: class extends Node {
      kind = 'drive'
      distortion: number
      constructor(amount: number) {
        super()
        this.distortion = amount
        h.made.push(this as unknown as Fake)
      }
    },
  }
})

import spec from '@latch/engine-ts/nodes/audio/svf-filter'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const src = () => ({ connect: vi.fn(), disconnect: vi.fn() })
const run = (
  audio: unknown,
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) => runNode(spec, { nodeId: 'svf', inputs: { audio, ...inputs }, controls })
const filters = () => h.made.filter((m) => m.kind === 'filter')
const drives = () => h.made.filter((m) => m.kind === 'drive')

beforeEach(() => {
  resetNodeState()
  h.made = []
})

describe('svf-filter (SVF Filter)', () => {
  it('splits its input into lowpass, highpass, bandpass and notch at one cutoff', async () => {
    const a = src()
    const out = await run(a, { cutoff: 800, resonance: 0 })
    expect(filters().map((f) => f.options.type)).toEqual([
      'lowpass',
      'highpass',
      'bandpass',
      'notch',
    ])
    expect(['lowpass', 'highpass', 'bandpass', 'notch'].map((p) => out.get(p))).toEqual(filters())
    for (const f of filters()) {
      expect(a.connect).toHaveBeenCalledWith(f)
      expect([f.frequency.value, f.Q.value]).toEqual([800, 0.5])
    }
  })

  it('maps Resonance 0–1 to Q 0.5–20, and a wired cutoff or resonance wins', async () => {
    const a = src()
    await run(a, { cutoff: 800, resonance: 1 })
    expect(filters()[0].Q.value).toBe(20)
    await run(a, { cutoff: 800, resonance: 1 }, { cutoff: 2000, resonance: 0.5 })
    expect(filters().map((f) => [f.frequency.value, f.Q.value])).toEqual(
      Array(4).fill([2000, 10.25])
    )
  })

  it('with Drive on, the input goes through the drive into all four', async () => {
    const a = src()
    await run(a, { drive: 0.4 })
    const [drive] = drives()
    expect(drive.distortion).toBe(0.4)
    expect(a.connect.mock.calls).toEqual([[drive]])
    for (const f of filters()) expect(drive.connect).toHaveBeenCalledWith(f)
    await run(a, { drive: 0.7 })
    expect(drive.distortion).toBe(0.7)
    expect(drives()).toHaveLength(1)
  })

  it('turning Drive on and off reroutes, and frees the drive', async () => {
    const a = src()
    await run(a, { drive: 0 })
    await run(a, { drive: 0.5 })
    const [drive] = drives()
    for (const f of filters()) expect(a.disconnect).toHaveBeenCalledWith(f)
    expect(a.connect).toHaveBeenCalledWith(drive)
    a.connect.mockClear()
    await run(a, { drive: 0 })
    expect(drive.disconnect).toHaveBeenCalled()
    expect(drive.disposed).toBe(true)
    expect(a.connect.mock.calls).toEqual(filters().map((f) => [f]))
  })

  it('a new input with Drive on lets the old one go from the drive (it used to stay connected)', async () => {
    const a = src()
    const b = src()
    await run(a, { drive: 0.5 })
    await run(b, { drive: 0.5 })
    const [drive] = drives()
    expect(a.disconnect).toHaveBeenCalledWith(drive)
    expect(b.connect).toHaveBeenCalledWith(drive)
  })

  it('outputs nothing with nothing to filter, and frees everything on Stop', async () => {
    const out = await run(null)
    expect(['lowpass', 'highpass', 'bandpass', 'notch'].map((p) => out.get(p))).toEqual([
      null,
      null,
      null,
      null,
    ])
    await run(src(), { drive: 0.3 })
    resetNodeState()
    expect(h.made.every((m) => m.disposed)).toBe(true)
  })
})
