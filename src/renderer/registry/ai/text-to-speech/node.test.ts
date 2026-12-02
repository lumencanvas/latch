import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  type Fn = (...a: unknown[]) => unknown
  const speakers: Array<{ say: Fn & { mock: { calls: unknown[][] } }; stop: Fn; dispose: Fn; speaking: boolean; level: () => number; opts: Record<string, unknown> }> = []
  const gains: Array<{ gain: { value: number }; disconnect: ReturnType<typeof vi.fn> }> = []
  return { speak: vi.fn(), cancel: vi.fn(), speakers, gains, connect: vi.fn() }
})
vi.mock('tone', () => ({
  getContext: () => ({
    rawContext: {
      createGain: () => {
        const g = { gain: { value: 1 }, disconnect: vi.fn() }
        h.gains.push(g)
        return g
      },
    },
  }),
  getDestination: () => 'speakers',
  connect: h.connect,
}))
vi.mock('@/services/audio/AudioManager', () => ({ audioManager: { getMasterOutput: () => 'master' } }))
vi.mock('@hackbuild/speak', () => ({
  kokoroEngine: (o: unknown) => ({ id: 'kokoro', o }),
  createSpeaker: (opts: Record<string, unknown>) => {
    const s = { say: vi.fn(async (_t: string) => {}), stop: vi.fn(), dispose: vi.fn(), speaking: true, level: () => 0.4, opts }
    h.speakers.push(s as never)
    return s
  },
}))
vi.mock('@/services/ai/TextToSpeechService', () => ({
  textToSpeechService: {
    isSupported: () => true,
    speak: (...a: unknown[]) => {
      h.speak(...a)
      return {}
    },
    cancel: h.cancel,
  },
}))

import spec from './node'
import { runNode } from '../../../../../tests/helpers/testNode'
import { agreeToKokoro } from '@/services/ai/kokoro'
import { kokoroStates } from './kokoroVoice'

beforeEach(() => {
  h.speak.mockClear()
  h.cancel.mockClear()
  h.speakers.length = 0
  h.gains.length = 0
  localStorage.clear()
})

describe('Text to Speech', () => {
  it('Stop silences it at once (a barge-in), on its rising edge, and Auto Speak does not start it again', async () => {
    const controls = { text: 'a long story', autoSpeak: true }
    let out = await runNode(spec, { nodeId: 't1', inputs: {}, controls })
    expect(h.speak).toHaveBeenCalledTimes(1)
    expect(out.get('speaking')).toBe(true)
    h.cancel.mockClear()
    out = await runNode(spec, { nodeId: 't1', inputs: { stop: true }, controls })
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(out.get('speaking')).toBe(false)
    await runNode(spec, { nodeId: 't1', inputs: { stop: true }, controls }) // held: no more
    await runNode(spec, { nodeId: 't1', inputs: {}, controls })
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(h.speak).toHaveBeenCalledTimes(1)
  })

  it('Stop while quiet does nothing, and a Speak in the same frame as Stop is held back', async () => {
    const controls = { text: 'hi' }
    await runNode(spec, { nodeId: 't2', inputs: { stop: true }, controls })
    expect(h.cancel).not.toHaveBeenCalled()
    await runNode(spec, { nodeId: 't2', inputs: {}, controls })
    await runNode(spec, { nodeId: 't2', inputs: { trigger: true, stop: true }, controls })
    expect(h.speak).not.toHaveBeenCalled()
  })

describe('Text to Speech buttons', () => {
  it('Speak and Stop on the node do what the Speak and Stop inputs do', async () => {
    const controls = { text: 'from the button' }
    await spec.actions!.speak('b1')
    await runNode(spec, { nodeId: 'b1', inputs: {}, controls })
    expect(h.speak).toHaveBeenCalledTimes(1)
    await runNode(spec, { nodeId: 'b1', inputs: {}, controls })
    expect(h.speak).toHaveBeenCalledTimes(1) // one press, one sentence
    h.cancel.mockClear()
    await spec.actions!.stop('b1')
    const out = await runNode(spec, { nodeId: 'b1', inputs: {}, controls })
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(out.get('speaking')).toBe(false)
  })
})

describe('Text to Speech with Kokoro', () => {
  const kokoro = { text: 'hello there', engine: 'kokoro', kokoroVoice: 'bm_george', rate: 1.1, volume: 0.5 }

  it('does nothing until the person allows Kokoro, and says how', async () => {
    const out = await runNode(spec, { nodeId: 'k1', inputs: { trigger: true }, controls: kokoro })
    expect(h.speakers).toHaveLength(0)
    expect(String(out.get('status'))).toMatch(/Allow Kokoro/)
    expect(out.get('speaking')).toBe(false)
  })

  it('speaks through the master, at the volume, and stops on Stop', async () => {
    agreeToKokoro()
    const out = await runNode(spec, { nodeId: 'k2', inputs: { trigger: true }, controls: kokoro })
    expect(h.speakers).toHaveLength(1)
    const sp = h.speakers[0]
    expect(sp.opts.voice).toEqual({ voice: 'bm_george', rate: 1.1 })
    expect(h.connect).toHaveBeenCalledWith(h.gains[0], 'master') // LATCH's master bus (the recorders' tap), not past it
    expect(h.gains[0].gain.value).toBe(0.5)
    expect(sp.say).toHaveBeenCalledWith('hello there')
    expect(out.get('speaking')).toBe(true)
    expect(out.get('level')).toBe(0.4)
    expect(h.speak).not.toHaveBeenCalled() // not the system voice
    await runNode(spec, { nodeId: 'k2', inputs: { stop: true }, controls: kokoro })
    expect(sp.stop).toHaveBeenCalled()
  })

  it('a new voice or rate changes the speaker in place (dragging Rate does not cut speech); the system voice frees it', async () => {
    agreeToKokoro()
    await runNode(spec, { nodeId: 'k3', inputs: { trigger: true }, controls: kokoro })
    const stops = (h.speakers[0].stop as unknown as { mock: { calls: unknown[] } }).mock.calls.length // Speak stops what came before
    await runNode(spec, { nodeId: 'k3', inputs: {}, controls: { ...kokoro, kokoroVoice: 'af_heart', rate: 1.3 } })
    expect(h.speakers).toHaveLength(1)
    expect(h.speakers[0].opts.voice).toEqual({ voice: 'af_heart', rate: 1.3 })
    expect((h.speakers[0].stop as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(stops)
    await runNode(spec, { nodeId: 'k3', inputs: {}, controls: { ...kokoro, engine: 'system' } })
    expect(h.speakers[0].dispose).toHaveBeenCalled()
    expect(h.gains[0].disconnect).toHaveBeenCalled()
    expect(kokoroStates.has('k3')).toBe(false)
  })

  it('Allow Kokoro asks with the whole notice before agreeing', async () => {
    const allow = spec.actions!.allowKokoro
    // happy-dom 21 has no window.confirm to spy on: stand one in.
    const confirm = vi.fn((_message?: string) => false)
    vi.stubGlobal('confirm', confirm)
    expect(await allow('k4')).toMatch(/not loaded/)
    expect(confirm.mock.calls[0][0]).toMatch(/GPL-3\.0[\s\S]*jsDelivr/)
    expect(localStorage.length).toBe(0)
    confirm.mockReturnValueOnce(true)
    expect(await allow('k4')).toMatch(/allowed/)
    expect(await allow('k4')).toMatch(/is allowed/) // asked once
    expect(confirm).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})
})
