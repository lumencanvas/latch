import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => {
  const made: Array<{ kind: string; state?: string; started?: number; stopped: boolean; disposed: boolean; loop?: boolean; to?: unknown; rate?: number }> = []
  return { made, separate: vi.fn(), now: 10 }
})
vi.mock('tone', () => {
  class Gain {
    disposed = false
    constructor() { h.made.push(this as never); (this as never as { kind: string }).kind = 'gain' }
    dispose() { this.disposed = true }
  }
  class Player {
    kind = 'player'
    state = 'stopped'
    loop = false
    started?: number
    stopped = false
    disposed = false
    to?: unknown
    rate: number
    constructor(buf: { rate: number }) { this.rate = buf.rate; h.made.push(this as never) }
    connect(g: unknown) { this.to = g; return this }
    start(t: number) { this.started = t; this.state = 'started' }
    stop() { this.stopped = true; this.state = 'stopped' }
    dispose() { this.disposed = true }
  }
  class ToneAudioBuffer { rate: number; constructor(b: { sampleRate: number }) { this.rate = b.sampleRate } }
  return {
    Gain,
    Player,
    ToneAudioBuffer,
    now: () => h.now,
    getContext: () => ({ rawContext: { createBuffer: (_c: number, _l: number, rate: number) => ({ sampleRate: rate, copyToChannel() {} }) } }),
  }
})
vi.mock('@/services/ai/AIInference', () => ({ aiInference: { separateStems: h.separate } }))
vi.mock('@/services/assets/AssetStorage', () => ({ assetStorageManager: { getAssetUrl: async () => 'blob:song' } }))

import spec, { stemsStates } from '@latch/engine-ts/nodes/audio/stem-split'
import { STEMS } from './node'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  resetNodeState()
  h.made.length = 0
  h.separate.mockReset()
  h.separate.mockImplementation(async (left: Float32Array, _r: Float32Array, _q: string, onProgress?: (p: number) => void) => {
    onProgress?.(75)
    return STEMS.map(() => [new Float32Array(left.length), new Float32Array(left.length)])
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8))))
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(public ch: number, public len: number, public rate: number) {}
    async decodeAudioData() {
      return { duration: 2, numberOfChannels: 1, getChannelData: () => new Float32Array(88200) }
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Split Stems', () => {
  it('separates a song into four stems on four outputs, at 44.1 kHz, and plays them together', async () => {
    const controls = { file: 'asset_song', quality: 'fast', autoPlay: false, loop: true }
    await runNode(spec, { nodeId: 's1', inputs: { separate: true }, controls })
    await settle()
    expect(h.separate).toHaveBeenCalledTimes(1)
    const [l, r, q] = h.separate.mock.calls[0]
    expect([l.length, r.length, q]).toEqual([88200, 88200, 'fast']) // mono doubled to stereo
    let out = await runNode(spec, { nodeId: 's1', inputs: {}, controls })
    expect(out.get('done')).toBe(true)
    expect(out.get('ready')).toBe(true)
    const players = h.made.filter((m) => m.kind === 'player')
    const gains = STEMS.map((s) => out.get(s))
    expect(players).toHaveLength(4)
    expect(players.map((p) => p.to)).toEqual(gains) // each stem into its own output
    expect(players.every((p) => p.rate === 44100)).toBe(true)
    expect(players.every((p) => p.started === undefined)).toBe(true) // Play when ready is off
    out = await runNode(spec, { nodeId: 's1', inputs: { play: true }, controls })
    expect(new Set(players.map((p) => p.started)).size).toBe(1) // one start time for all four
    expect(players[0].loop).toBe(true)
    for (const p of players) p.state = 'stopped' // the start is still scheduled, not reached
    await runNode(spec, { nodeId: 's1', inputs: { stop: true }, controls })
    expect(players.every((p) => p.stopped)).toBe(true) // Stop right after Play cancels it
  })

  it('reports progress, asks for a song when there is none, and frees everything on Stop', async () => {
    let out = await runNode(spec, { nodeId: 's2', inputs: { separate: true }, controls: {} })
    expect(out.get('status')).toMatch(/Choose a song/)
    await runNode(spec, { nodeId: 's2', inputs: { separate: false }, controls: { url: 'https://x.test/a.mp3', autoPlay: true } })
    await runNode(spec, { nodeId: 's2', inputs: { separate: true }, controls: { url: 'https://x.test/a.mp3', autoPlay: true } })
    await settle()
    out = await runNode(spec, { nodeId: 's2', inputs: {}, controls: {} })
    expect(out.get('progress')).toBe(1)
    expect(out.get('status')).toMatch(/^2 s in four stems, [\d.]+× real time$/)
    expect(out.get('speed')).toBeGreaterThan(0)
    const players = h.made.filter((m) => m.kind === 'player')
    expect(players.every((p) => p.started !== undefined)).toBe(true) // Play when ready
    stemsStates.delete('s2')
    expect(h.made.every((m) => m.disposed)).toBe(true)
  })

  it('says why a song can\'t be separated', async () => {
    h.separate.mockRejectedValueOnce(new Error('out of memory'))
    await runNode(spec, { nodeId: 's3', inputs: { separate: true }, controls: { file: 'asset_song' } })
    await settle()
    const out = await runNode(spec, { nodeId: 's3', inputs: {}, controls: {} })
    expect(out.get('status')).toMatch(/Couldn't separate it: out of memory/)
    expect(out.get('ready')).toBe(false)
  })

  it('Stop or delete stops the separation in the worker, not only the wait', async () => {
    let signal: AbortSignal | undefined
    h.separate.mockImplementationOnce((_l: Float32Array, _r: Float32Array, _q: string, _p: unknown, s?: AbortSignal) => {
      signal = s
      return new Promise(() => {}) // still separating
    })
    await runNode(spec, { nodeId: 's4', inputs: { separate: true }, controls: { file: 'asset_song' } })
    await settle()
    expect(signal?.aborted).toBe(false)
    stemsStates.delete('s4')
    expect(signal?.aborted).toBe(true)
  })
})

describe('Split Stems sources', () => {
  it('an empty wired URL leaves the typed one, not the song picked underneath', async () => {
    const controls = { file: 'asset_song', url: 'https://x.test/typed.mp3', quality: 'fast', autoPlay: false }
    await runNode(spec, { nodeId: 's9', inputs: { separate: true, url: '' }, controls })
    await settle()
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual(['https://x.test/typed.mp3'])
  })
})
