/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): recordings
 * written here, fetched by URL or through the library, decoded at 44.1 kHz by the fake's WAV reader
 * (tests/helpers/fakeDecode.ts), and heard by the AI service (tests/helpers/fakeAi.ts), which
 * answers what the story says. The voice is kept in Store's table (tests/helpers/fakeNet.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.8) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)
/** At a low rate, so the files stay small: a second and a half, half a second, and over a minute. */
const RATE = 200
const SPEECH = wavFile([wave(300, 0.4), wave(300, 1.3, 0.5)], RATE)
const SHORT = wavFile([wave(100, 0.4)], RATE)
const LONG = wavFile([wave(20 * 61, 0.3)], 20)
const SILENCE = wavFile([wave(300, 0.4, 0.002)], RATE)

const numbers = (seed: number) => Array.from({ length: 192 }, (_, i) => Math.round(Math.sin(i * seed) * 1e6) / 1e6)
const VOICE = numbers(0.7)
const kept = (embedding: unknown) => ({ type: 'voice', engine: 'zonos3-mini', embedding })

const flow = { flow: 'F' }
const key = (source: string) => `F\u001fClone Voice: ${source}`

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; action?: string; net?: Step['net']; after?: number }

/** Frames 0.1 s apart from 1 s (`after` more, once), controls carried over, nothing wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1 + (f.after ?? 0)) * 1e6) / 1e6
    const net = [...(i === 0 ? [flow] : []), ...(f.net ?? [])]
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? [], stop: f.stop, action: f.action, t, net }
  })
}

/** Fetch `n` answered with a file. */
const ok = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })
const url = (name: string) => ({ url: `https://audio.test/${name}.wav` })

export default defineVectors({
  net: [
    // Nothing picked, then no permission: neither asks for anything. With it: fetched, decoded and
    // heard (a press while it's busy starts nothing), its progress reported, its voice out and Done
    // that frame, written to the table 200 ms later. Forget deletes it; Clone makes it again.
    story({}, [
      {},
      { action: 'clone' },
      { controls: url('ana') },
      { inputs: { clone: true } },
      { controls: { permission: true }, inputs: { clone: true } },
      { action: 'clone' },
      { inputs: { clone: true }, net: [ok(0, SPEECH), { aiAnswer: VOICE }, { aiLandFrames: 2 }] },
      { net: [{ aiProgress: 40 }] },
      {},
      {},
      { after: 0.2 },
      { action: 'forget' },
      { after: 0.3 },
      { action: 'clone' },
      { net: [ok(1, SPEECH), { aiLandFrames: 1 }] },
      {},
      {},
    ]),
    // A voice kept before: out once the table has answered. Another recording has none; back to the
    // first brings its voice back. What was kept but isn't a voice is none. Stop keeps it.
    story({ ...url('ana'), permission: true }, [
      { net: [{ storeRow: [key('https://audio.test/ana.wav'), kept(VOICE)] }, { storeRow: [key('https://audio.test/odd.wav'), kept([1, 2])] }] },
      {},
      { controls: url('ben') },
      {},
      { controls: url('ana') },
      { controls: url('odd') },
      {},
      { controls: { url: '' } },
      { controls: url('ana'), stop: true },
      {},
    ]),
    // Through the library, and what can't be cloned: a file that isn't there, one that doesn't load,
    // one too short, one silent, the engine refusing. The error goes with the recording it's about.
    // One over a minute is heard for its first.
    story({ file: 'asset_ana', permission: true }, [
      { net: [{ asset: ['asset_ana', 'https://audio.test/ana.wav'] }], action: 'clone' },
      {},
      { net: [ok(0, SHORT)] },
      {},
      { action: 'clone' },
      {},
      { net: [ok(1, SILENCE)] },
      {},
      { controls: { file: 'asset_gone' } },
      { action: 'clone' },
      {},
      {},
      { controls: { file: 'asset_ana' }, inputs: { url: 'https://audio.test/missing.wav' }, wired: ['url'], action: 'clone' },
      { inputs: { url: 'https://audio.test/missing.wav' }, wired: ['url'], net: [{ respond: 2, status: 404, body: 'Not found' }] },
      { inputs: { url: 'https://audio.test/missing.wav' }, wired: ['url'] },
      { inputs: { url: '' }, wired: ['url'], net: [{ aiInferFail: 'it needs WebGPU' }], action: 'clone' },
      {},
      { net: [ok(3, SPEECH)] },
      {},
      { net: [{ aiInferFail: null }, { aiAnswer: VOICE }], action: 'clone' },
      {},
      { net: [ok(4, LONG)] },
      {},
      {},
    ]),
    // Stop while the file loads and while the model listens: what lands after is dropped. The
    // recording changed while it's heard: the voice is kept for the one it was made from.
    story({ ...url('a'), permission: true }, [
      { net: [{ aiAnswer: VOICE }, { aiLandFrames: 2 }], action: 'clone' },
      { stop: true },
      { net: [ok(0, SPEECH)] },
      { action: 'clone' },
      { net: [ok(1, SPEECH)] },
      { net: [{ aiProgress: 50 }] },
      { stop: true },
      {},
      {},
      { action: 'clone' },
      { net: [ok(2, SPEECH)] },
      { controls: url('b') },
      {},
      {},
      { controls: url('a') },
      { after: 0.3 },
    ]),
  ],
})
