import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  analysers: [] as Array<{ fftSize: number; level: number; low: number; context: { sampleRate: number }; getFloatTimeDomainData: (a: Float32Array) => void; getByteFrequencyData: (a: Uint8Array) => void }>,
}))
vi.mock('tone', () => ({
  getContext: () => ({
    rawContext: {
      createAnalyser: () => {
        const a = {
          fftSize: 2048,
          level: 0,
          low: 0,
          context: { sampleRate: 48000 },
          // A sine at the set level, and its energy in the low band (where an open vowel's is).
          getFloatTimeDomainData(buf: Float32Array) { for (let i = 0; i < buf.length; i++) buf[i] = a.level * Math.sin(i / 8) },
          getByteFrequencyData(buf: Uint8Array) { buf.fill(0); for (let i = 2; i < 20; i++) buf[i] = a.low },
        }
        h.analysers.push(a)
        return a
      },
    },
  }),
}))

import spec, { loadLipSync } from '@latch/engine-ts/nodes/characters/lip-sync'
import { registerAvatar, unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { registerVoiceOutput } from '@/services/audio/voiceMouths'
import type { Avatar } from '@hackbuild/avatar/three'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let handles: AvatarHandle[] = []
function avatar() {
  const exprs = new Map<string, number>()
  const a = { root: { name: 'root' }, expressions: { setValue: (n: string, w: number) => void exprs.set(n, w) }, update() {}, dispose() {} } as unknown as Avatar
  const handle = registerAvatar(a)
  handles.push(handle)
  return { root: a.root, exprs }
}
const audio = () => ({ connect: vi.fn(), disconnect: vi.fn() })

/** A bellows voice frame (centimetres, as the probe hears them). */
const frame = (o: Partial<Record<string, number | boolean>>) => ({
  jaw: 0.2, lipAperture: 0.5, lipProtrusion: 0, lipWidth: 0.5, labiodental: 0,
  tongueBodyX: 0, tongueBodyY: 0, tongueTipX: 0, tongueTipY: 0, velum: 0, sounding: true, ...o,
})

const top = (e: Map<string, number>) => [...['aa', 'ih', 'ou', 'ee', 'oh']].sort((x, y) => (e.get(y) ?? 0) - (e.get(x) ?? 0))[0]

beforeEach(async () => {
  resetNodeState()
  for (const x of handles) unregisterAvatar(x)
  handles = []
  h.analysers = []
  await loadLipSync()
})

describe('lip-sync (Lip Sync)', () => {
  it('follows a bellows voice\'s own mouth: open vowel, rounded vowel, silence', async () => {
    const av = avatar()
    const voice = audio()
    let now: ReturnType<typeof frame> | null = frame({ jaw: 1.7, lipAperture: 1.6, lipWidth: 1 })
    registerVoiceOutput(voice, () => now as never)
    let [out] = await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l1')
    expect(top(av.exprs)).toBe('aa')
    expect([out.get('source'), out.get('vowel')]).toEqual(['voice', 'aa'])
    expect(out.get('object')).toBe(av.root)

    now = frame({ jaw: 0.2, lipAperture: 0.4, lipProtrusion: 1.4, lipWidth: 0 })
    ;[out] = await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l1')
    expect(top(av.exprs)).toBe('ou')
    expect(out.get('vowel')).toBe('ou')

    now = frame({ sounding: false })
    ;[out] = await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l1')
    expect(out.get('source')).toBe('silent')
    expect(Math.max(...['aa', 'ih', 'ou', 'ee', 'oh'].map((v) => av.exprs.get(v) ?? 0))).toBe(0)
    expect(h.analysers).toHaveLength(0) // a voice is read, not listened to
  })

  it('lets go of the mouth when silent, so a camera mouth or an expression shows between words', async () => {
    const av = avatar()
    const voice = audio()
    let now: ReturnType<typeof frame> = frame({ jaw: 1.7, lipAperture: 1.6, lipWidth: 1 })
    registerVoiceOutput(voice, () => now as never)
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l8')
    expect(av.exprs.get('aa')).toBeGreaterThan(0.2)
    now = frame({ sounding: false })
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l8')
    expect(av.exprs.get('aa')).toBe(0) // closes once
    av.exprs.set('aa', 0.6) // another node's mouth
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }, { inputs: { object: av.root, audio: voice } }], 'l8')
    expect(av.exprs.get('aa')).toBe(0.6)
    now = frame({ jaw: 1.7, lipAperture: 1.6, lipWidth: 1 })
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l8')
    expect(av.exprs.get('aa')).not.toBe(0.6) // speaking again: it takes the mouth back
  })

  it('Strength scales the mouth', async () => {
    const av = avatar()
    const voice = audio()
    registerVoiceOutput(voice, () => frame({ jaw: 1.7, lipAperture: 1.6, lipWidth: 1 }) as never)
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l2')
    const full = av.exprs.get('aa') ?? 0
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice }, controls: { strength: 0.5 } }], 'l2')
    expect(full).toBeGreaterThan(0.2)
    expect(av.exprs.get('aa')).toBeCloseTo(full / 2, 5)
  })

  it('any other audio moves the mouth by its level, and closes it in silence', async () => {
    const av = avatar()
    const mic = audio()
    await runFrames(spec, [{ inputs: { object: av.root, audio: mic } }], 'l3')
    expect(h.analysers).toHaveLength(1)
    expect(mic.connect).toHaveBeenCalledWith(h.analysers[0])
    h.analysers[0].level = 0.3
    h.analysers[0].low = 200
    let out = new Map<string, unknown>()
    for (let i = 0; i < 20; i++) [out] = await runFrames(spec, [{ inputs: { object: av.root, audio: mic } }], 'l3')
    expect(out.get('source')).toBe('level')
    expect(out.get('open') as number).toBeGreaterThan(0.1)
    expect(av.exprs.get('aa') ?? 0).toBeGreaterThan(0.05)
    h.analysers[0].level = 0
    h.analysers[0].low = 0
    for (let i = 0; i < 60; i++) [out] = await runFrames(spec, [{ inputs: { object: av.root, audio: mic } }], 'l3')
    expect(out.get('open') as number).toBeLessThan(0.02)
    expect(mic.connect).toHaveBeenCalledTimes(1) // connected once, not every frame
  })

  it('a bellows voice without mouth readouts (Mouth Voice, Mouth Outputs off) is followed by its level', async () => {
    const av = avatar()
    const voice = audio()
    registerVoiceOutput(voice, () => null)
    await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l7')
    expect(h.analysers).toHaveLength(1)
    expect(voice.connect).toHaveBeenCalledWith(h.analysers[0])
    h.analysers[0].level = 0.3
    h.analysers[0].low = 200
    let out = new Map<string, unknown>()
    for (let i = 0; i < 20; i++) [out] = await runFrames(spec, [{ inputs: { object: av.root, audio: voice } }], 'l7')
    expect(out.get('source')).toBe('level')
    expect(out.get('open') as number).toBeGreaterThan(0.1)
  })

  it('Level only listens to a bellows voice instead of reading its mouth', async () => {
    const av = avatar()
    const voice = audio()
    registerVoiceOutput(voice, () => frame({ jaw: 1.7, lipAperture: 1.6, lipWidth: 1 }) as never)
    const [out] = await runFrames(spec, [{ inputs: { object: av.root, audio: voice }, controls: { mode: 'level' } }], 'l4')
    expect(h.analysers).toHaveLength(1)
    expect(out.get('source')).not.toBe('voice')
  })

  it("follows a voice it can't hear by its words: each word's mouth as Spoken reaches it, closed when it ends", async () => {
    const av = avatar()
    const text = 'Hello there, Boxy'
    const open = () => Math.max(...['aa', 'ih', 'ou', 'ee', 'oh'].map((v) => av.exprs.get(v) ?? 0))
    const run = (spoken: number, speaking: boolean, n = 1) =>
      runFrames(spec, Array.from({ length: n }, () => ({ inputs: { object: av.root, text, spoken, speaking }, deltaTime: 1 / 60 })), 'w1')

    let out = (await run(0, false, 3)).at(-1)!
    expect(out.get('source')).toBe('silent') // the text is in, the voice hasn't started
    expect(open()).toBe(0)

    out = (await run(0, true, 6)).at(-1)!
    expect(out.get('source')).toBe('words')
    expect(open()).toBeGreaterThan(0.05)

    out = (await run(text.indexOf('there'), true, 6)).at(-1)!
    expect(out.get('source')).toBe('words')

    await run(text.length, false, 1) // the voice ends
    out = (await run(text.length, false, 60)).at(-1)! // it closes smoothly
    expect(out.get('source')).toBe('silent')
    expect(open()).toBe(0)
  })

  it("keeps the words the voice is saying while a new text streams in, and takes the new one when the voice starts it", async () => {
    const av = avatar()
    const old = 'Hello there friend'
    const frame = (text: string, spoken: number, speaking: boolean) => ({ inputs: { object: av.root, text, spoken, speaking } })
    let [out] = await runFrames(spec, [frame(old, 0, true), frame(old, 6, true)], 'w3').then((r) => r.slice(-1))
    expect(out.get('source')).toBe('words')
    // The next reply streams into Text while the voice is still on "there": the mouth keeps going.
    const outs = await runFrames(spec, [frame('', 8, true), frame('Oh', 9, true), frame('Oh no', 10, true)], 'w3')
    for (const o of outs) expect(o.get('source')).toBe('words')
    // The voice ends, then starts the new text: its first word shapes the mouth.
    await runFrames(spec, Array.from({ length: 60 }, () => frame('Oh no', old.length, false)), 'w3')
    ;[out] = (await runFrames(spec, [frame('Oh no', 0, true), frame('Oh no', 0, true)], 'w3')).slice(-1)
    expect(out.get('source')).toBe('words')
  })

  it('with Spoken but not Speaking wired, a stale Spoken moves nothing', async () => {
    const av = avatar()
    const outs = await runFrames(spec, Array.from({ length: 5 }, () => ({ inputs: { object: av.root, text: 'Next reply streaming', spoken: 46 } })), 'w4')
    expect(outs.at(-1)!.get('source')).toBe('silent')
    expect(av.exprs.size).toBe(0)
  })

  it('without Spoken wired, Text changes nothing (the mouth follows the audio as before)', async () => {
    const av = avatar()
    const [out] = await runFrames(spec, [{ inputs: { object: av.root, text: 'Hello there' } }], 'w2')
    expect(out.get('source')).toBe('silent')
    expect(av.exprs.size).toBe(0)
  })

  it('stopping disconnects the listener and closes the mouth; a plain model is refused', async () => {
    const av = avatar()
    const mic = audio()
    await runFrames(spec, [{ inputs: { object: av.root, audio: mic } }], 'l5')
    av.exprs.set('aa', 0.7)
    resetNodeState()
    expect(mic.disconnect).toHaveBeenCalledWith(h.analysers[0])
    expect(av.exprs.get('aa')).toBe(0)
    const [bad] = await runFrames(spec, [{ inputs: { object: { plain: true } } }], 'l6')
    expect(String(bad.get('_error'))).toMatch(/Avatar/)
  })
})
