import { describe, it, expect, beforeEach, vi } from 'vitest'

type Capture = { stopRaw: () => Promise<{ channels: Float32Array[]; sampleRate: number }> }
const h = vi.hoisted(() => ({
  players: [] as FakePlayer[], now: 0, capture: null as null | Capture,
  startCapture: null as null | (() => Promise<Capture>), copies: 0, shifts: 0,
}))
interface FakePlayer { loaded: boolean; state: string; buffer: { duration: number; reverse: boolean; get: () => unknown }; loop: boolean; loopStart: number; loopEnd: number; reverse: boolean; playbackRate: number; volume: { value: number }; seek: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; restart: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; dispose: () => void }

vi.mock('tone', () => {
  const mkBuffer = (duration: number) => ({ duration, reverse: false, get: () => ({ numberOfChannels: 1, length: 4, sampleRate: 4, getChannelData: () => new Float32Array([1, 2, 3, 4]) }) })
  class Player {
    loaded = true; state = 'stopped'; buffer = mkBuffer(10); loop = false; loopStart = 0; loopEnd = 0; reverse = false; playbackRate = 1; volume = { value: 0 }
    seek = vi.fn(); start = vi.fn(() => { this.state = 'started' }); restart = vi.fn(); stop = vi.fn(() => { this.state = 'stopped' }); dispose = vi.fn()
    constructor() { h.players.push(this as unknown as FakePlayer) }
  }
  return {
    Player,
    ToneAudioBuffer: class { duration = 10; reverse = false; constructor(public raw: unknown) {} get() { return this.raw } },
    now: () => h.now,
    getContext: () => ({ rawContext: { createBuffer: (c: number, n: number) => (h.copies++, { numberOfChannels: c, length: n, sampleRate: 4, copyToChannel: vi.fn(), getChannelData: () => new Float32Array(n) }) } }),
  }
})
vi.mock('@/services/capture/pcmCapture', () => ({ startPcmCapture: async () => (h.startCapture ? h.startCapture() : h.capture) }))
vi.mock('bellowsjs', () => ({ pitchShiftOffline: (d: Float32Array) => (h.shifts++, d) }))

import spec from '@latch/engine-ts/nodes/audio/audio-player'
import { playheadFraction, regionOf } from '@latch/engine-ts/nodes/audio/audio-player/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  resetNodeState()
  h.players = []
  h.now = 0
  h.capture = null
  h.startCapture = null
  h.copies = 0
  h.shifts = 0
})

const settle = () => new Promise((r) => setTimeout(r, 220)) // past the pitch settle time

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
  it('keeps the same loop section when reversed (the buffer flips, so its loop points mirror)', async () => {
    await runFrames(spec, [{ controls: { url: 'a.wav', loop: true, loopStart: 2, loopEnd: 6, reverse: true } }], 'p1')
    const p = h.players[0]
    expect([p.loopStart, p.loopEnd, p.reverse]).toEqual([4, 8, true])
    await runFrames(spec, [{ inputs: { position: 0.5 }, controls: { url: 'a.wav', reverse: true } }], 'p1')
    await runFrames(spec, [{ inputs: { position: 0.25 }, controls: { url: 'a.wav', reverse: true } }], 'p1')
    expect(p.start).toHaveBeenCalledWith(undefined, 7.499) // clip time 2.5 s, in the reversed buffer
    h.now = 1
    const [out] = await runFrames(spec, [{ inputs: { position: 0.25 }, controls: { url: 'a.wav', reverse: true } }], 'p1')
    expect(out.get('position')).toBeCloseTo(0.15, 3) // playing backwards from 2.5 s
  })

  it('jumps when Position changes (not on its first value), restarting rather than seeking', async () => {
    await runFrames(spec, [{ inputs: { position: 0.5 }, controls: { url: 'a.wav' } }], 'p4')
    const p = h.players[0]
    expect(p.start).not.toHaveBeenCalled()
    await runFrames(spec, [{ inputs: { position: 0.6 }, controls: { url: 'a.wav' } }], 'p4')
    expect(p.start).toHaveBeenCalledWith(undefined, 6)
    h.now = 1
    const [out] = await runFrames(spec, [{ inputs: { position: 0.6 }, controls: { url: 'a.wav' } }], 'p4')
    expect(out.get('position')).toBe(0.7)
    await runFrames(spec, [{ inputs: { position: 0.1 }, controls: { url: 'a.wav' } }], 'p4')
    expect(p.restart).toHaveBeenCalledWith(undefined, 1) // seek would keep the old end time
    expect(p.seek).not.toHaveBeenCalled()
  })

  it('reports the playhead from the loop start, and for an autoplayed clip', async () => {
    await runFrames(spec, [{ inputs: { play: 1 }, controls: { url: 'a.wav', loop: true, loopStart: 2 } }], 'p5')
    expect(h.players[0].start).toHaveBeenCalledWith(undefined, 2)
    h.now = 1
    const [looped] = await runFrames(spec, [{ inputs: { play: 0 }, controls: { url: 'a.wav', loop: true, loopStart: 2 } }], 'p5')
    expect(looped.get('position')).toBe(0.3)
    h.now = 5
    await runFrames(spec, [{ controls: { url: 'b.wav', autoplay: true } }], 'p6')
    h.players.at(-1)!.state = 'started' // Tone's autostart
    await runFrames(spec, [{ controls: { url: 'b.wav', autoplay: true } }], 'p6')
    h.now = 6
    const [auto] = await runFrames(spec, [{ controls: { url: 'b.wav', autoplay: true } }], 'p6')
    expect(auto.get('position')).toBe(0.1)
  })

  it('applies a pitch to a playing clip from where it is, settles first, and copies the clip only once pitched', async () => {
    await runFrames(spec, [{ inputs: { play: 1 }, controls: { url: 'a.wav' } }], 'p7')
    expect(h.copies).toBe(0) // played at its own pitch: no second copy in memory
    h.now = 2
    for (const pitch of [1, 2, 3]) await runFrames(spec, [{ controls: { url: 'a.wav', pitch } }], 'p7') // a dragged slider
    await settle()
    expect(h.shifts).toBe(1) // only the setting it came to rest on was worked out
    expect(h.players[0].restart).toHaveBeenCalledWith(undefined, 2)
  })

  it('clears a pitch error when the clip changes', async () => {
    h.players = []
    await runFrames(spec, [{ controls: { url: 'long.wav' } }], 'p8')
    h.players[0].buffer.duration = 120
    const [long] = await runFrames(spec, [{ controls: { url: 'long.wav', pitch: 2 } }], 'p8')
    expect(long.get('error')).toMatch(/up to 60 s/)
    const [next] = await runFrames(spec, [{ controls: { url: 'short.wav', pitch: 0 } }], 'p8')
    expect(next.get('error')).toBeNull()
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

  it('makes no player when a recording finishes after Stop', async () => {
    let finish: (v: { channels: Float32Array[]; sampleRate: number }) => void = () => {}
    h.capture = { stopRaw: () => new Promise((r) => { finish = r }) }
    const mic = {}
    await runFrames(spec, [{ inputs: { audio: mic, record: 1 } }], 'p9')
    await flush()
    await runFrames(spec, [{ inputs: { audio: mic, record: 0 } }, { inputs: { audio: mic, record: 1 } }], 'p9')
    resetNodeState() // Stop while the last block is on its way
    finish({ channels: [new Float32Array(8), new Float32Array(8)], sampleRate: 48000 })
    await flush()
    expect(h.players).toHaveLength(0)
  })

  it('stops a capture that starts after a quick Record off and on', async () => {
    const pending: Array<(c: Capture) => void> = []
    h.startCapture = () => new Promise((r) => pending.push(r))
    const caps = [0, 1].map(() => ({ stopRaw: vi.fn(async () => ({ channels: [new Float32Array(0), new Float32Array(0)], sampleRate: 48000 })) }))
    const mic = {}
    for (const record of [1, 0, 1, 0, 1]) await runFrames(spec, [{ inputs: { audio: mic, record } }], 'p10') // on, off, on
    pending[0](caps[0])
    pending[1](caps[1])
    await flush()
    expect(caps[0].stopRaw).toHaveBeenCalled() // the first start's capture is stale: stopped
    expect(caps[1].stopRaw).not.toHaveBeenCalled() // the live one records
  })

  it('asks for a sound before recording', async () => {
    const [out] = await runFrames(spec, [{ inputs: { record: 1 }, controls: { url: 'a.wav' } }], 'p3')
    expect(out.get('error')).toMatch(/Record from/)
  })
})
