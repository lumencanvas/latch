import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

// Speech to Text's Voice mode through the real executor and @hackbuild/listen's VAD machine: the
// audio buffer and the AI worker are stand-ins, fed a scripted 16 kHz signal 100 ms per frame.
const h = vi.hoisted(() => {
  const st = { tap: [] as Float32Array[], tapping: false, speaking: false, loaded: true }
  const svc = {
    setVadThreshold: vi.fn(),
    setVadSilenceDuration: vi.fn(),
    connectSource: vi.fn(async () => {}),
    disconnect: vi.fn(),
    connected: true,
    getVadState: () => ({ speaking: st.speaking }),
    getBuffer: () => new Float32Array(0),
    getFullBuffer: () => new Float32Array(0),
    clearBuffer: vi.fn(),
    startTap: () => { st.tapping = true },
    stopTap: () => { st.tapping = false; st.tap = [] },
    takeTap: () => {
      const all = st.tap.splice(0)
      const out = new Float32Array(all.reduce((n, c) => n + c.length, 0))
      let o = 0
      for (const c of all) { out.set(c, o); o += c.length }
      return out
    },
  }
  return {
    st,
    svc,
    transcribe: vi.fn(async (_a: Float32Array) => 'hello'),
    vadProbs: vi.fn(async (_k: string, _f: Float32Array): Promise<number[]> => []),
    releaseVad: vi.fn(),
  }
})

vi.mock('@/services/ai/AIInference', () => ({
  aiInference: {
    isModelLoaded: () => h.st.loaded,
    getModelInfo: () => ({ progress: 0 }),
    getDefaultModel: () => 'default',
    transcribe: h.transcribe,
    vadProbs: h.vadProbs,
    releaseVad: h.releaseVad,
  },
}))
vi.mock('@latch/engine-ts/services/audio/AudioBufferService', () => ({
  // A function, not an arrow: the executor calls it with `new` (vitest 4+ mocks keep that rule).
  AudioBufferServiceImpl: vi.fn(function () { return h.svc }),
}))

import { speechRecognitionExecutor } from '@latch/engine-ts/nodes/ai/speech-recognition'
import { voiceStates } from '@latch/engine-ts/nodes/ai/speech-recognition'

const flush = () => new Promise((r) => setTimeout(r, 0))
const toneNode = { connect: () => {} }
const STEP = 1600 // 100 ms at 16 kHz

function ctx(nodeId: string, inputs: Record<string, unknown>, controls: Record<string, unknown>): ExecutionContext {
  return {
    nodeId,
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 0,
    totalTime: 0,
    frameCount: 0,
  }
}

const tone = (amp: number, n: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / 16000))
const HUM = 0.001 // the room: about −63 dB
const MODERATE = 0.0035 // about 11 dB over it: speech when idle, not while the voice talks
const LOUD = 0.3

interface Frame { speaking: boolean; speechStart: boolean; bargeIn: boolean; text: string; error: string }

/** Plays a script of [amplitude, seconds] through `node`, one engine frame per 100 ms. */
async function play(node: string, script: Array<[number, number]>, controls: Record<string, unknown>, talking = false, silero = false): Promise<Frame[]> {
  const frames: Frame[] = []
  for (const [amp, sec] of script) {
    for (let t = 0; t < sec * 10; t++) {
      h.st.tap.push(tone(amp, STEP))
      const out = speechRecognitionExecutor(ctx(node, { audio: toneNode, talking }, { mode: 'voice', vadSilenceDuration: 500, ...controls })) as Map<string, unknown>
      frames.push({ speaking: !!out.get('speaking'), speechStart: !!out.get('speechStart'), bargeIn: !!out.get('bargeIn'), text: String(out.get('text') ?? ''), error: String(out.get('error') ?? '') })
      if (silero) for (let k = 0; k < 3; k++) await flush()
    }
  }
  await flush()
  return frames
}

const count = (fs: Frame[], k: keyof Frame) => fs.filter((f) => f[k] === true).length

beforeEach(() => {
  h.transcribe.mockClear()
  h.vadProbs.mockReset()
  h.releaseVad.mockClear()
  h.st.tap = []
  h.st.speaking = false
  h.st.loaded = true
})

async function connect(node: string, controls: Record<string, unknown>) {
  speechRecognitionExecutor(ctx(node, { audio: toneNode }, { mode: 'voice', ...controls }))
  await flush() // connectSource resolves
}

describe('Speech to Text, Voice mode', () => {
  it('hears one utterance, pulses Speech Start once, and transcribes the whole of it', async () => {
    await connect('v1', { detector: 'level' })
    const fs = await play('v1', [[HUM, 1], [LOUD, 1], [HUM, 1.5]], { detector: 'level' })
    expect(count(fs, 'speechStart')).toBe(1)
    expect(count(fs, 'bargeIn')).toBe(0)
    expect(fs[15].speaking).toBe(true)
    expect(fs[fs.length - 1].speaking).toBe(false)
    expect(h.transcribe).toHaveBeenCalledTimes(1)
    const sec = h.transcribe.mock.calls[0][0].length / 16000
    expect(sec).toBeGreaterThan(1.2) // the speech, the pad before it and the pause after
    expect(sec).toBeLessThan(2.2)
    const last = speechRecognitionExecutor(ctx('v1', { audio: toneNode }, { mode: 'voice', detector: 'level', vadSilenceDuration: 500 })) as Map<string, unknown>
    expect(last.get('text')).toBe('hello')
  })

  it('while Talking, ignores what it would hear when idle, and fires Barge In on clear speech', async () => {
    await connect('v2', { detector: 'level' })
    const idle = await play('v2', [[HUM, 1], [MODERATE, 1], [HUM, 1]], { detector: 'level' })
    expect(count(idle, 'speechStart')).toBe(1)
    const talking = await play('v2', [[HUM, 1], [MODERATE, 1], [HUM, 1]], { detector: 'level' }, true)
    expect(count(talking, 'speechStart')).toBe(0)
    const barge = await play('v2', [[HUM, 1], [LOUD, 1], [HUM, 1]], { detector: 'level' }, true)
    expect(count(barge, 'speechStart')).toBe(1)
    expect(count(barge, 'bargeIn')).toBe(1)
  })

  it('runs Silero in the worker, one stream per node, and frees it when the mode changes', async () => {
    h.vadProbs.mockImplementation(async (_k, f) => {
      const out: number[] = []
      for (let i = 0; i + 512 <= f.length; i += 512) {
        let s = 0
        for (let j = i; j < i + 512; j++) s += f[j] * f[j]
        out.push(Math.sqrt(s / 512) > 0.01 ? 0.95 : 0.02)
      }
      return out
    })
    await connect('v3', {})
    const fs = await play('v3', [[HUM, 0.5], [LOUD, 1], [HUM, 1]], {}, false, true)
    expect(count(fs, 'speechStart')).toBe(1)
    expect(h.transcribe).toHaveBeenCalledTimes(1)
    const keys = new Set(h.vadProbs.mock.calls.map((c) => c[0]))
    expect(keys.size).toBe(1)
    const [key] = keys
    speechRecognitionExecutor(ctx('v3', { audio: toneNode }, { mode: 'vad' }))
    expect(h.releaseVad).toHaveBeenCalledWith(key)
    expect(voiceStates.has('v3')).toBe(false)
  })

  it('falls back to the level when Silero cannot load, and says so', async () => {
    h.vadProbs.mockRejectedValue(new Error('offline'))
    await connect('v4', {})
    const fs = await play('v4', [[HUM, 1], [LOUD, 1], [HUM, 1]], {}, false, true)
    expect(fs[fs.length - 1].error).toMatch(/Silero VAD unavailable.*offline/)
    expect(count(fs, 'speechStart')).toBe(1)
    expect(h.vadProbs).toHaveBeenCalledTimes(1) // not retried every frame
  })
})

describe('Speech to Text before its model is loaded', () => {
  it('still hears: Speech Start and Barge In work, and only transcribing waits for the model', async () => {
    h.st.loaded = false
    await connect('m1', { detector: 'level' })
    const fs = await play('m1', [[HUM, 1], [LOUD, 1], [HUM, 1]], { detector: 'level' }, true)
    expect(count(fs, 'speechStart')).toBe(1)
    expect(count(fs, 'bargeIn')).toBe(1)
    expect(h.transcribe).not.toHaveBeenCalled()
    const out = speechRecognitionExecutor(ctx('m1', { audio: toneNode }, { mode: 'voice', detector: 'level' })) as Map<string, unknown>
    expect(out.get('_error')).toMatch(/Model not loaded/)
    // What was said before the model loaded isn't transcribed late.
    h.st.loaded = true
    await play('m1', [[HUM, 0.5]], { detector: 'level' })
    expect(h.transcribe).not.toHaveBeenCalled()
  })
})

describe('Speech to Text, the other modes', () => {
  it('pulse Speech Start when the level detector starts hearing, and Barge In while Talking', async () => {
    const run = (talking: boolean) => speechRecognitionExecutor(ctx('o1', { audio: toneNode, talking }, { mode: 'vad' })) as Map<string, unknown>
    run(false)
    await flush()
    expect(run(false).get('speechStart')).toBe(false)
    h.st.speaking = true
    const start = run(true)
    expect(start.get('speechStart')).toBe(true)
    expect(start.get('bargeIn')).toBe(true)
    expect(run(true).get('speechStart')).toBe(false) // one pulse
  })
})
