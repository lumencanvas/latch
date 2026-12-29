import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  gains: [] as Array<{ gain: { value: number }; disposed: boolean }>,
  shapers: [] as Array<{ map: (x: number) => number; connect: ReturnType<typeof vi.fn>; disposed: boolean }>,
  followers: [] as Array<{ smoothing: number; connect: ReturnType<typeof vi.fn>; disposed: boolean }>,
  level: 0,
}))
vi.mock('tone', () => {
  class Node { disposed = false; connect = vi.fn(); disconnect = vi.fn(); dispose() { this.disposed = true } }
  return {
    Gain: class extends Node { gain: { value: number }; constructor(v: number) { super(); this.gain = { value: v }; h.gains.push(this) } },
    Follower: class extends Node { constructor(public smoothing: number) { super(); h.followers.push(this) } },
    WaveShaper: class extends Node {
      map: (x: number) => number
      constructor(map: (x: number) => number) { super(); this.map = map; h.shapers.push(this) }
      setMap(map: (x: number) => number) { this.map = map; return this }
    },
    Meter: class extends Node { getValue() { return h.level } },
  }
})

import spec from '@latch/engine-ts/nodes/audio/audio-duck'
import { dbToAmp, duckAmount, duckGain } from '@latch/engine-ts/nodes/audio/audio-duck/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const src = () => ({ connect: vi.fn(), disconnect: vi.fn() })

beforeEach(() => {
  resetNodeState()
  h.gains = []
  h.shapers = []
  h.followers = []
  h.level = 0
})

describe('duck logic', () => {
  it('leaves the music alone below the threshold and takes the full depth 12 dB above', () => {
    const t = dbToAmp(-30)
    expect(duckGain(0, 0.75, -30)).toBe(1)
    expect(duckGain(t, 0.75, -30)).toBe(1)
    expect(duckGain(4 * t, 0.75, -30)).toBeCloseTo(0.25)
    expect(duckGain(1, 0.75, -30)).toBeCloseTo(0.25)
    const mid = duckAmount(2.5 * t, 0.75, -30)
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(0.75)
    expect(duckGain(-4 * t, 1, -30)).toBeCloseTo(0) // the envelope's sign doesn't matter
    expect(duckAmount(1, 5, -30)).toBe(1) // depth clamped
  })
})

describe('audio-duck (Duck)', () => {
  it("routes the music through a gain the key's envelope pulls down, and reports how far", async () => {
    const music = src()
    const voice = src()
    h.level = 1 // the key is loud
    const [out] = await runFrames(spec, [{ inputs: { audio: music, key: voice }, controls: { depth: 0.6, threshold: -30, release: 0.4 } }], 'd1')
    const [gain] = h.gains
    const [follower] = h.followers
    const [shaper] = h.shapers
    expect(music.connect).toHaveBeenCalledWith(gain)
    expect(voice.connect).toHaveBeenCalledWith(follower)
    expect(follower.connect).toHaveBeenCalledWith(shaper)
    expect(shaper.connect).toHaveBeenCalledWith(gain.gain) // the curve drives the gain at audio rate
    expect(gain.gain.value).toBe(0) // so the gain is the curve's output alone
    expect(follower.smoothing).toBe(0.4)
    expect([shaper.map(0), shaper.map(1)]).toEqual([1, expect.closeTo(0.4)])
    expect(out.get('audio')).toBe(gain)
    expect(out.get('amount')).toBeCloseTo(0.6)
  })

  it('redraws the curve when Depth changes, rewires a new key, and cleans up on Stop', async () => {
    const music = src()
    const a = src()
    const b = src()
    await runFrames(spec, [{ inputs: { audio: music, key: a }, controls: { depth: 0.5 } }], 'd2')
    expect(h.shapers[0].map(1)).toBeCloseTo(0.5)
    await runFrames(spec, [{ inputs: { audio: music, key: b }, controls: { depth: 1 } }], 'd2')
    expect(h.shapers[0].map(1)).toBeCloseTo(0)
    expect(a.disconnect).toHaveBeenCalledWith(h.followers[0])
    expect(b.connect).toHaveBeenCalledWith(h.followers[0])
    resetNodeState()
    expect(b.disconnect).toHaveBeenCalledWith(h.followers[0])
    expect(music.disconnect).toHaveBeenCalledWith(h.gains[0])
    expect([h.gains[0], h.followers[0], h.shapers[0]].every((n) => n.disposed)).toBe(true)
  })

  it('outputs nothing without music, and no ducking without a key', async () => {
    h.level = 1
    const [none] = await runFrames(spec, [{ inputs: {} }], 'd3')
    expect([none.get('audio'), none.get('amount')]).toEqual([null, 0])
  })
})
