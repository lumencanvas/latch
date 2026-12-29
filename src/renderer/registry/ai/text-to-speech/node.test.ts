import { readFileSync } from 'node:fs'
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
    // `say` starts a new utterance at once, as the real speaker's does, and resolves when the test
    // says it has played (or was stopped): `played` holds each say's resolver.
    const s = {
      utterance: 0,
      played: [] as Array<() => void>,
      say: vi.fn((_t: string) => {
        s.utterance++
        return new Promise<void>((r) => s.played.push(r))
      }),
      stop: vi.fn(), dispose: vi.fn(), resetEngines: vi.fn(), speaking: true, level: () => 0.4, opts,
    }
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

import { openQuestion } from '@/services/ask'
import spec from '@latch/engine-ts/nodes/ai/text-to-speech'
import { runNode } from '../../../../../tests/helpers/testNode'
import { agreeToKokoro, kokoroAgreed, kokoroAgreedNatively } from '@/services/ai/kokoro'
import { madeVoices } from './madeVoice'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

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
    expect(madeVoices.has('k3')).toBe(false)
  })

  it('Allow Kokoro asks with the whole notice before agreeing', async () => {
    const allow = spec.actions!.allowKokoro
    const answer = async (yes: boolean) => {
      const said = allow('k4')
      await vi.waitFor(() => expect(openQuestion.value?.text).toMatch(/GPL-3\.0[\s\S]*jsDelivr/))
      openQuestion.value!.answer(yes)
      return said
    }
    expect(await answer(false)).toMatch(/not loaded/)
    expect(localStorage.length).toBe(0)
    expect(await answer(true)).toMatch(/allowed/)
    expect(await allow('k4')).toMatch(/is allowed/) // asked once
    expect(openQuestion.value).toBeNull()
  })

  it('an agreement from before the native player had Kokoro holds in the browser, and Allow Kokoro asks again for the rest', async () => {
    agreeToKokoro()
    localStorage.removeItem('latch.kokoro.agreed.native')
    expect([kokoroAgreed(), kokoroAgreedNatively()]).toEqual([true, false])
    const said = spec.actions!.allowKokoro('k5')
    await vi.waitFor(() => expect(openQuestion.value?.text).toMatch(/play natively/))
    openQuestion.value!.answer(true)
    expect(await said).toMatch(/allowed/)
    expect(kokoroAgreedNatively()).toBe(true)
  })

  it('what is agreed to for the native player is the eSpeak NG it fetches', () => {
    const rust = readFileSync('native/crates/latch-host-voice/src/reading.rs', 'utf8')
    const pinned = /ESPEAK[^=]*= \(\s*"[^"]+",\s*"([0-9a-f]{64})"/.exec(rust)?.[1]
    agreeToKokoro()
    expect(localStorage.getItem('latch.kokoro.agreed.native')).toBe(pinned)
  })
})
})

describe('Spoken: how far the voice has got', () => {
  type Hooks = { onstart?: () => void; onboundary?: (i: number) => void; onend?: () => void; onerror?: () => void }
  const hooksOf = (call: number) => h.speak.mock.calls[call][1] as Hooks

  it('the system voice reports each word it reaches, then the whole text at its end', async () => {
    const controls = { text: 'Hello there, friend.' }
    let out = await runNode(spec, { nodeId: 's1', inputs: { trigger: true }, controls })
    expect(out.get('spoken')).toBe(0)
    const hooks = hooksOf(0)
    hooks.onstart?.()
    hooks.onboundary?.(6)
    out = await runNode(spec, { nodeId: 's1', inputs: {}, controls })
    expect(out.get('spoken')).toBe(6)
    hooks.onend?.()
    out = await runNode(spec, { nodeId: 's1', inputs: {}, controls })
    expect(out.get('spoken')).toBe(controls.text.length)
    expect(out.get('speaking')).toBe(false)
    // Speaking again starts over.
    await runNode(spec, { nodeId: 's1', inputs: { trigger: false }, controls })
    out = await runNode(spec, { nodeId: 's1', inputs: { trigger: true }, controls })
    expect(out.get('spoken')).toBe(0)
  })

  it("a stopped or replaced sentence's late events change nothing (no cues fire for words never said)", async () => {
    const controls = { text: 'one two three four', autoSpeak: true }
    await runNode(spec, { nodeId: 's2', inputs: {}, controls })
    const first = hooksOf(0)
    first.onstart?.()
    first.onboundary?.(4)
    await runNode(spec, { nodeId: 's2', inputs: { stop: true }, controls })
    first.onend?.() // the browser ends a cancelled utterance
    let out = await runNode(spec, { nodeId: 's2', inputs: {}, controls })
    expect(out.get('spoken')).toBe(4) // not the whole text
    // A new text replaces the sentence: the old one's end doesn't clear Speaking.
    const next = { text: 'five six', autoSpeak: true }
    await runNode(spec, { nodeId: 's2', inputs: {}, controls: next })
    first.onend?.()
    out = await runNode(spec, { nodeId: 's2', inputs: {}, controls: next })
    expect(out.get('speaking')).toBe(true)
    expect(out.get('spoken')).toBe(0)
  })

  it('a system voice that reports no words is estimated from the time since it started', async () => {
    let now = 1000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const controls = { text: 'a sentence of about forty characters ok', rate: 1 }
    await runNode(spec, { nodeId: 's3', inputs: { trigger: true }, controls })
    hooksOf(0).onstart?.()
    now += 1000 // a second in, no boundary events
    let out = await runNode(spec, { nodeId: 's3', inputs: {}, controls })
    expect(out.get('spoken')).toBeGreaterThanOrEqual(10)
    expect(out.get('spoken')).toBeLessThanOrEqual(18)
    now += 60_000 // never past the last character before the end
    out = await runNode(spec, { nodeId: 's3', inputs: {}, controls })
    expect(out.get('spoken')).toBe(controls.text.length - 1)
    clock.mockRestore()
  })

  it('Kokoro reports its progress in the current text, and the whole text when it ends', async () => {
    agreeToKokoro()
    const controls = { text: 'Hi! Nice to see you. ', engine: 'kokoro' }
    await runNode(spec, { nodeId: 'k5', inputs: { trigger: true }, controls })
    const sp = h.speakers[0] as unknown as { utterance: number; opts: { onProgress: (p: { utterance: number; offset: number; kind: string }) => void } }
    sp.opts.onProgress({ utterance: sp.utterance, offset: 4, kind: 'word' })
    sp.opts.onProgress({ utterance: sp.utterance - 1, offset: 15, kind: 'word' }) // an older sentence's
    let out = await runNode(spec, { nodeId: 'k5', inputs: {}, controls })
    expect(out.get('spoken')).toBe(4)
    sp.opts.onProgress({ utterance: sp.utterance, offset: 20, kind: 'end' }) // the last segment, before the trailing space
    out = await runNode(spec, { nodeId: 'k5', inputs: {}, controls })
    expect(out.get('spoken')).toBe(controls.text.length)
  })

  it("Kokoro reaches the end when the sentence has played, even when its last piece had nothing to say; not when it was stopped", async () => {
    agreeToKokoro()
    const controls = { text: 'See you soon! 🙂 *waves*', engine: 'kokoro' }
    await runNode(spec, { nodeId: 'k6', inputs: { trigger: true }, controls })
    const sp = h.speakers[0] as unknown as { utterance: number; played: Array<() => void>; opts: { onProgress: (p: { utterance: number; offset: number; kind: string }) => void } }
    sp.opts.onProgress({ utterance: sp.utterance, offset: 13, kind: 'end' }) // "See you soon!" ends; the rest is never reported
    let out = await runNode(spec, { nodeId: 'k6', inputs: {}, controls })
    expect(out.get('spoken')).toBe(13)
    sp.played[0]()
    await Promise.resolve()
    out = await runNode(spec, { nodeId: 'k6', inputs: {}, controls })
    expect(out.get('spoken')).toBe(controls.text.length)

    // Stopped part way: its say resolves too, but the words after weren't said.
    await runNode(spec, { nodeId: 'k6', inputs: { trigger: false }, controls })
    await runNode(spec, { nodeId: 'k6', inputs: { trigger: true }, controls })
    sp.opts.onProgress({ utterance: sp.utterance, offset: 4, kind: 'word' })
    await runNode(spec, { nodeId: 'k6', inputs: { stop: true }, controls })
    sp.played[1]()
    await Promise.resolve()
    out = await runNode(spec, { nodeId: 'k6', inputs: {}, controls })
    expect(out.get('spoken')).toBe(4)
  })
})
