import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ players: [] as FakePlayer[], now: 0, capture: null as null | { stopRaw: () => Promise<{ channels: Float32Array[]; sampleRate: number }> } }))
interface FakePlayer { loaded: boolean; state: string; buffer: { duration: number; reverse: boolean; get: () => unknown }; loop: boolean; loopStart: number; loopEnd: number; reverse: boolean; playbackRate: number; volume: { value: number }; seek: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; dispose: () => void }

vi.mock('tone', () => {
  const mkBuffer = (duration: number) => ({ duration, reverse: false, get: () => ({ numberOfChannels: 1, length: 4, sampleRate: 4, getChannelData: () => new Float32Array([1, 2, 3, 4]) }) })
  class Player {
    loaded = true; state = 'stopped'; buffer = mkBuffer(10); loop = false; loopStart = 0; loopEnd = 0; reverse = false; playbackRate = 1; volume = { value: 0 }
    seek = vi.fn(); start = vi.fn(() => { this.state = 'started' }); stop = vi.fn(() => { this.state = 'stopped' }); dispose = vi.fn()
    constructor() { h.players.push(this as unknown as FakePlayer) }
  }
  return {
    Player,
    ToneAudioBuffer: class { duration = 1; reverse = false; constructor(public raw: unknown) {} get() { return this.raw } },
    now: () => h.now,
    getContext: () => ({ rawContext: { createBuffer: (_c: number, n: number) => ({ length: n, copyToChannel: vi.fn() }) } }),
  }
})
vi.mock('@/services/capture/pcmCapture', () => ({ startPcmCapture: async () => h.capture }))

import spec from './node'
import { playheadFraction, regionOf } from './logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  resetNodeState()
  h.players = []
  h.now = 0
  h.capture = null
})

describe('sampler arithmetic', () => {
  it('keeps loop points inside the clip, 0 meaning the end', () => {
    expect(regionOf(10, 2, 0)).toEqual({ start: 2, end: 10 })
    expect(regionOf(10, 2, 5)).toEqual({ start: 2, end: 5 })
    expect(regionOf(10, 3, 1)).toEqual({ start: 3, end: 10 })
  })

  it('tracks the playhead, wrapping in a loop', () => {
    expect(playheadFraction(2, 0, 1, 10, null)).toBe(0.2)
    expect(playheadFraction(20, 0, 1, 10, null)).toBe(1)
    expect(playheadFraction(6, 2, 1, 10, { start: 2, end: 6 })).toBe(0.4) // 2+6=8 → wraps to 4
  })
})

describe('audio-player (Audio Player / Sampler)', () => {
  it('sets loop points and reverse, and jumps when Position changes', async () => {
    await runFrames(spec, [{ controls: { url: 'a.wav', loop: true, loopStart: 2, loopEnd: 6, reverse: true } }], 'p1')
    const p = h.players[0]
    expect([p.loopStart, p.loopEnd, p.reverse]).toEqual([2, 6, true])
    await runFrames(spec, [{ inputs: { position: 0.5 }, controls: { url: 'a.wav' } }], 'p1')
    expect(p.start).toHaveBeenCalledWith(undefined, 5)
    h.now = 1
    const [out] = await runFrames(spec, [{ inputs: { position: 0.5 }, controls: { url: 'a.wav' } }], 'p1')
    expect(out.get('position')).toBe(0.6)
    await runFrames(spec, [{ inputs: { position: 0.1 }, controls: { url: 'a.wav' } }], 'p1')
    expect(p.seek).toHaveBeenCalledWith(1)
  })

  it('records from its input into the player', async () => {
    h.capture = { stopRaw: async () => ({ channels: [new Float32Array(8), new Float32Array(8)], sampleRate: 48000 }) }
    const mic = {}
    const [r] = await runFrames(spec, [{ inputs: { audio: mic, record: 1 } }], 'p2')
    expect(r.get('recording')).toBe(true)
    await flush()
    await runFrames(spec, [{ inputs: { audio: mic, record: 0 } }], 'p2')
    const [done] = await runFrames(spec, [{ inputs: { audio: mic, record: 1 } }], 'p2')
    expect(done.get('recording')).toBe(false)
    await flush()
    await flush()
    expect(h.players[0].buffer).toMatchObject({ raw: { length: 8 } })
  })

  it('asks for a sound before recording', async () => {
    const [out] = await runFrames(spec, [{ inputs: { record: 1 }, controls: { url: 'a.wav' } }], 'p3')
    expect(out.get('error')).toMatch(/Record from/)
  })
})
