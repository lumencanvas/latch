import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  mic: null as null | { connect: ReturnType<typeof vi.fn> },
  allow: true,
  asks: 0,
  meters: [] as Array<{ disposed: boolean; value: number | number[] }>,
}))
vi.mock('tone', () => ({
  Meter: class {
    disposed = false
    value: number | number[] = -24
    constructor() {
      h.meters.push(this)
    }
    getValue() {
      return this.value
    }
    dispose() {
      this.disposed = true
    }
  },
}))
vi.mock('@/services/audio/AudioManager', () => ({
  audioManager: {
    get hasMicrophone() {
      return h.mic !== null
    },
    get microphoneSource() {
      return h.mic
    },
    requestMicrophoneAccess: async () => {
      h.asks++
      if (!h.allow) throw new Error('NotAllowedError')
      h.mic = { connect: vi.fn() }
    },
  },
}))

import spec from '@latch/engine-ts/nodes/inputs/audio-input'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 100_000
const listen = (controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'mic', controls })

beforeEach(() => {
  resetNodeState()
  Object.assign(h, { mic: null, allow: true, asks: 0, meters: [] })
  now += 60_000 // past any earlier test's retry wait
  vi.spyOn(Date, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('audio-input (Audio Input)', () => {
  it('asks for the microphone, then outputs it and its level', async () => {
    const out = await listen()
    expect(h.asks).toBe(1)
    expect(out.get('audio')).toBe(h.mic)
    expect(h.mic!.connect).toHaveBeenCalledWith(h.meters[0])
    expect(out.get('level')).toBe(-24)
    h.meters[0].value = [-6, -9] // a stereo meter reads its first channel
    expect((await listen()).get('level')).toBe(-6)
    expect(h.meters).toHaveLength(1)
    expect(h.asks).toBe(1)
  })

  it('outputs nothing while turned off, without asking', async () => {
    const out = await listen({ enabled: false })
    expect([out.get('audio'), out.get('level')]).toEqual([null, -Infinity])
    expect(h.asks).toBe(0)
  })

  it('says the microphone was refused, and asks again only every few seconds', async () => {
    h.allow = false
    const out = await listen()
    expect(out.get('_error')).toBe('Microphone access denied')
    expect([out.get('audio'), out.get('level')]).toEqual([null, -Infinity])
    for (let f = 0; f < 60; f++) await listen() // a second of frames
    expect(h.asks).toBe(1)
    now += 3001
    await listen()
    expect(h.asks).toBe(2)
  })

  it('on Stop frees its meter', async () => {
    await listen()
    resetNodeState()
    expect(h.meters[0].disposed).toBe(true)
  })
})
