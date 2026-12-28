import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

interface Mic { device: string; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }
const h = vi.hoisted(() => ({
  mics: new Map<string, Mic>(),
  allow: true,
  asks: [] as string[],
  meters: [] as Array<{ disposed: boolean; value: number | number[] }>,
  bass: -Infinity,
}))
vi.mock('tone', () => {
  class Reader {
    disposed = false
    dispose() {
      this.disposed = true
    }
  }
  return {
    Meter: class extends Reader {
      value: number | number[] = -24
      constructor() {
        super()
        h.meters.push(this)
      }
      getValue() {
        return this.value
      }
    },
    FFT: class extends Reader {
      getValue() {
        return new Float32Array(256).fill(h.bass)
      }
    },
  }
})
vi.mock('@/services/audio/microphones', () => ({
  microphones: {
    get: (device: string) => h.mics.get(device) ?? null,
    open: async (device: string) => {
      h.asks.push(device)
      if (!h.allow) throw new Error('NotAllowedError')
      h.mics.set(device, { device, connect: vi.fn(), disconnect: vi.fn() })
      return h.mics.get(device)
    },
    close: (device: string) => h.mics.delete(device),
  },
}))

import spec from '@latch/engine-ts/nodes/inputs/audio-input'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 100_000
const listen = (controls: Record<string, unknown> = {}, nodeId = 'mic') => runNode(spec, { nodeId, controls })
const heard = async (...args: Parameters<typeof listen>) => ((await listen(...args)).get('audio') as Mic | null)?.device ?? null

beforeEach(() => {
  resetNodeState()
  h.mics.clear()
  Object.assign(h, { allow: true, asks: [], meters: [], bass: -Infinity })
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('audio-input (Audio Input)', () => {
  it('asks for the microphone, then outputs it and its level', async () => {
    const out = await listen()
    expect(h.asks).toEqual(['default'])
    const mic = h.mics.get('default')!
    expect(out.get('audio')).toBe(mic)
    expect(mic.connect).toHaveBeenCalledWith(h.meters[0])
    expect(out.get('level')).toBe(-24)
    h.meters[0].value = [-6, -9] // a stereo meter reads its first channel
    expect((await listen()).get('level')).toBe(-6)
    expect(h.meters).toHaveLength(1)
    expect(h.asks).toHaveLength(1)
  })

  it('hears the device picked in Source, beside a node that hears another', async () => {
    expect(await heard({ source: 'usb' })).toBe('usb')
    expect(await heard({ source: 'default' }, 'other')).toBe('default')
    expect([...h.mics.keys()]).toEqual(['usb', 'default'])
    // Moved to the other's: heard by both, and the one nobody hears is closed.
    const usb = h.mics.get('usb')!
    expect(await heard({ source: '' })).toBe('default')
    expect([...h.mics.keys()]).toEqual(['default'])
    expect(usb.disconnect).toHaveBeenCalledWith(h.meters[0])
    expect(h.mics.get('default')!.connect).toHaveBeenCalledWith(h.meters[0])
  })

  it('fires Beat where the bass jumps', async () => {
    const beats: unknown[] = []
    for (const bass of [-Infinity, -20, -20, -Infinity, -20]) {
      h.bass = bass
      beats.push((await listen()).get('beat'))
      now += 250
    }
    expect(beats).toEqual([false, true, false, false, true])
  })

  it('outputs nothing while turned off, and lets go of the microphone', async () => {
    await listen()
    const out = await listen({ enabled: false })
    expect([out.get('audio'), out.get('level'), out.get('beat')]).toEqual([null, -Infinity, false])
    expect(h.mics.size).toBe(0)
    expect(h.asks).toHaveLength(1)
  })

  it('says the microphone was refused, and asks again only every few seconds', async () => {
    h.allow = false
    const out = await listen()
    expect(out.get('_error')).toBe('Microphone access denied')
    expect([out.get('audio'), out.get('level')]).toEqual([null, -Infinity])
    for (let f = 0; f < 60; f++) await listen() // a second of frames
    expect(h.asks).toHaveLength(1)
    // Another device's is its own to refuse.
    await listen({ source: 'usb' }, 'other')
    expect(h.asks).toEqual(['default', 'usb'])
    now += 3001
    await listen()
    expect(h.asks).toEqual(['default', 'usb', 'default'])
  })

  it('on Stop frees its meter and closes the microphone, and Play asks at once', async () => {
    await listen()
    resetNodeState()
    expect(h.meters[0].disposed).toBe(true)
    expect(h.mics.size).toBe(0)
    h.allow = false
    await listen()
    resetNodeState()
    h.allow = true
    expect(await heard()).toBe('default')
  })
})
