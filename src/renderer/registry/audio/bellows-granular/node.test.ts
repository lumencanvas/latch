/**
 * Granular against a stand-in bellows kernel, fetch and audio decoder: what it loads, when, and
 * what it plays. The manager's engine-id reuse is tested in bellows-soundfont-keys.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  fetches: [] as string[],
  failing: new Set<string>(),
  assets: new Map<string, string>(),
  /** Fetches held open until released (loads still running). */
  held: null as Array<() => void> | null,
}))
vi.mock('@/services/audio/AudioManager', () => ({
  audioManager: { initialize: async () => {}, getMasterOutput: () => ({}) },
  Tone: {
    Gain: class {
      connect() {
        return this
      }
      disconnect() {}
      dispose() {}
    },
    connect: () => {},
  },
}))
vi.mock('@/services/assets', () => ({
  assetStorageManager: { getAssetUrl: async (id: string) => h.assets.get(id) ?? null },
}))
vi.mock('bellowsjs', () => ({}))

import spec from '@latch/engine-ts/nodes/audio/bellows-granular'
import { __resetGranularForTest } from '@latch/engine-ts/nodes/audio/bellows-granular/granularManager'
import {
  __resetBellowsForTest,
  __setKernelForTest,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks bellows and the library, so its runs aren't the app's: the stories' are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

function makeInst(engineId: string) {
  return {
    engineId,
    note: vi.fn(),
    on: vi.fn((n: number) => 100 + n),
    off: vi.fn(),
    param: vi.fn(),
    rampParam: vi.fn(),
    gain: vi.fn(),
    pan: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
    route: vi.fn(),
  }
}
function makeKernel() {
  let grains = 0
  const insts: ReturnType<typeof makeInst>[] = []
  return {
    insts,
    outputs: 1,
    inputs: 1,
    ctx: { currentTime: 0 },
    outputNode: vi.fn(),
    inputNode: vi.fn(),
    // Typed like bellows' (data, sampleRate, params), so the test can read the call's arguments.
    granular: vi.fn(
      (..._call: [data: Float32Array, sampleRate: number, params: Record<string, number>]) => {
        const i = makeInst(`granular:grain${grains++}`)
        insts.push(i)
        return i
      }
    ),
    voice: vi.fn((id: string) => {
      const i = makeInst(id)
      insts.push(i)
      return i
    }),
    bus: vi.fn(() => ({ id: 1 })),
    dispose: vi.fn(),
  }
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const frame = (
  id: string,
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) => runNode(spec, { nodeId: id, controls, inputs })
/** Loaded and playing. */
async function ready(
  id: string,
  controls: Record<string, unknown>,
  inputs: Record<string, unknown> = {}
) {
  await frame(id, controls, inputs)
  await settle()
  return frame(id, controls, inputs)
}
const fetchesOf = (url: string) => h.fetches.filter((u) => u === url).length
let k: ReturnType<typeof makeKernel>

beforeEach(() => {
  resetNodeState()
  __resetBellowsForTest()
  __resetGranularForTest()
  k = makeKernel()
  __setKernelForTest(k)
  h.fetches.length = 0
  h.failing.clear()
  h.assets.clear()
  h.held = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      h.fetches.push(url)
      if (h.held) await new Promise<void>((r) => h.held!.push(r))
      return h.failing.has(url)
        ? { ok: false, status: 404 }
        : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }
    })
  )
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        const left = new Float32Array(4800).fill(0.5)
        const right = new Float32Array(4800).fill(-0.1)
        return {
          length: 4800,
          sampleRate: 48000,
          numberOfChannels: 2,
          getChannelData: (c: number) => (c ? right : left),
        }
      }
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('bellows-granular (Granular)', () => {
  it('loads a file once, mixed to mono, and plays it with the controls, kept in range', async () => {
    const first = await frame('g', { url: 'https://x.test/a.wav' })
    expect(first.get('loading')).toBe(true)
    await settle()
    const out = await frame('g', {
      url: 'https://x.test/a.wav',
      grainSize: 9999,
      density: -1,
      baseNote: 59.6,
    })
    expect([out.get('seconds'), out.get('loading'), out.get('error')]).toEqual([0.1, false, ''])
    const [data, rate, params] = k.granular.mock.calls[0]
    expect([data.length, rate]).toEqual([4800, 48000])
    expect(data[0]).toBeCloseTo(0.2, 6) // (0.5 + -0.1) / 2
    expect([params.grainSize, params.density, params.baseNote]).toEqual([500, 0.5, 60])
    await frame('g', { url: 'https://x.test/a.wav' })
    expect(h.fetches).toEqual(['https://x.test/a.wav'])
    expect(k.granular).toHaveBeenCalledTimes(1)
  })

  it('Trigger plays the note or chord for its length; Gate holds it until released', async () => {
    const c = { url: '/a.wav', length: 0.5 }
    await ready('g', c, { note: 64, velocity: 100, trigger: 0 })
    await frame('g', c, { note: 64, velocity: 100, trigger: 1 })
    await frame('g', c, { note: 64, velocity: 100, trigger: 1 }) // held: once per press
    const inst = k.insts[0]
    expect(inst.note.mock.calls).toEqual([[64, { dur: { seconds: 0.5 }, vel: 100 / 127 }]])
    await frame('g', c, { notes: [60, 67, 200], velocity: 0.5, gate: 1 })
    await frame('g', c, { notes: [60, 67], velocity: 0.5, gate: 1 })
    expect(inst.on.mock.calls).toEqual([
      [60, 0.5],
      [67, 0.5],
    ])
    await frame('g', c, { gate: 0 })
    expect(inst.off.mock.calls).toEqual([[160], [167]])
  })

  it('reads a library file by its asset id, and says when it is missing', async () => {
    h.assets.set('asset_1', 'blob:local/1')
    await ready('g', { file: 'asset_1' })
    expect(h.fetches).toEqual(['blob:local/1'])
    expect(k.granular).toHaveBeenCalledTimes(1)
    expect((await ready('h', { file: 'gone' })).get('error')).toBe('Audio asset not found')
  })

  it('a wired URL wins; an empty one leaves the typed URL playing', async () => {
    await ready('g', { url: '/typed.wav', file: 'asset_1' }, { url: '/wired.wav' })
    await ready('g', { url: '/typed.wav', file: 'asset_1' }, { url: '' })
    expect(h.fetches).toEqual(['/wired.wav', '/typed.wav'])
  })

  it('a file that failed to load says why, and is tried again on Stop and Play', async () => {
    h.failing.add('/a.wav')
    const out = await ready('g', { url: '/a.wav' })
    expect(out.get('error')).toBe('Could not fetch the audio (404)')
    await frame('g', { url: '/a.wav' })
    expect(fetchesOf('/a.wav')).toBe(1) // not every frame
    h.failing.clear()
    resetNodeState()
    const again = await ready('g', { url: '/a.wav' })
    expect([fetchesOf('/a.wav'), again.get('error'), again.get('seconds')]).toEqual([2, '', 0.1])
  })

  it('seven nodes on seven files each load theirs once', async () => {
    const nodes = Array.from({ length: 7 }, (_, i) => [`n${i}`, { url: `/f${i}.wav` }] as const)
    for (const [id, c] of nodes.slice(0, 6)) await ready(id, c)
    for (let round = 0; round < 4; round++) {
      for (const [id, c] of nodes) await frame(id, c)
      await settle()
    }
    expect(nodes.map(([, c]) => fetchesOf(c.url))).toEqual([1, 1, 1, 1, 1, 1, 1])
  })

  it('files no node uses any more are let go, past six', async () => {
    for (let i = 0; i < 8; i++) await ready('g', { url: `/f${i}.wav` })
    await ready('g', { url: '/f0.wav' })
    expect(fetchesOf('/f0.wav')).toBe(2)
    await ready('g', { url: '/f7.wav' })
    expect(fetchesOf('/f7.wav')).toBe(1)
  })

  it('a file let go of while it loaded is not kept when it lands', async () => {
    h.held = []
    for (let i = 0; i < 8; i++) await frame('g', { url: `/f${i}.wav` }) // typing through URLs
    for (const release of h.held) release()
    h.held = null
    await settle()
    await ready('g', { url: '/f0.wav' })
    expect(fetchesOf('/f0.wav')).toBe(2)
  })

  it('no file lets go of the instrument; Stop frees it', async () => {
    await ready('g', { url: '/a.wav' })
    await frame('g', { url: '' })
    expect(k.insts[0].dispose).toHaveBeenCalledTimes(1)
    await ready('g', { url: '/a.wav' })
    resetNodeState()
    expect(k.insts[1].dispose).toHaveBeenCalledTimes(1)
  })
})
