/**
 * The capture service behind Speech to Text and the voice nodes, driven through its real capture
 * callback by a stand-in AudioContext. Reading the tap is in audioBufferTap.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AudioBufferServiceImpl } from '@latch/engine-ts/services/audio/AudioBufferService'

class FakeNode {
  connect = vi.fn()
  disconnect = vi.fn()
}
class FakeProcessor extends FakeNode {
  onaudioprocess: ((e: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null =
    null
}
class FakeAudioContext {
  static made: FakeAudioContext[] = []
  static rate = 16000
  sampleRate = FakeAudioContext.rate
  state = 'running'
  destination = {}
  processor = new FakeProcessor()
  analyser = Object.assign(new FakeNode(), {
    fftSize: 0,
    smoothingTimeConstant: 0,
    getFloatTimeDomainData: (a: Float32Array) => a.forEach((_, i) => (a[i] = i % 2 ? -0.5 : 0.5)),
  })
  close = vi.fn(async () => void (this.state = 'closed'))
  constructor() {
    FakeAudioContext.made.push(this)
  }
  createAnalyser() {
    return this.analyser
  }
  createScriptProcessor() {
    return this.processor
  }
  createGain() {
    return Object.assign(new FakeNode(), { gain: { value: 1 } })
  }
  createMediaStreamSource() {
    return new FakeNode()
  }
}
class FakeMediaStream {
  track = { stop: vi.fn() }
  getTracks() {
    return [this.track]
  }
}

let now = 0
let svc: AudioBufferServiceImpl
const ctx = () => FakeAudioContext.made.at(-1)!
/** One chunk arriving from the microphone, as the ScriptProcessor delivers it. */
const hear = (samples: Float32Array, at = now) => {
  now = at
  ctx().processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } })
}
const level = (v: number, n = 2048) => new Float32Array(n).fill(v)
const ramp = (from: number, n = 2048) => Float32Array.from({ length: n }, (_, i) => from + i)
const connect = (opts = {}) =>
  svc.connectSource(new FakeMediaStream() as unknown as MediaStream, opts)

beforeEach(() => {
  FakeAudioContext.made = []
  FakeAudioContext.rate = 16000
  now = 0
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('MediaStream', FakeMediaStream)
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  svc = new AudioBufferServiceImpl()
})
afterEach(() => {
  svc.disconnect()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('capturing', () => {
  it('keeps only the last few seconds it heard', async () => {
    await connect({ bufferDuration: 1 }) // 1 s at 16 kHz is 8 chunks of 2048
    for (let i = 0; i < 10; i++) hear(level(i))
    const all = svc.getFullBuffer()
    expect(all.length).toBe(8 * 2048)
    expect([all[0], all.at(-1)]).toEqual([2, 9])
  })

  it('gives the last N milliseconds, at 16 kHz from any rate', async () => {
    FakeAudioContext.rate = 48000
    await connect()
    for (let c = 0; c < 3; c++) hear(ramp(c * 2048))
    const last100 = svc.getBuffer(100) // 4,800 samples at 48 kHz, 1,600 at 16 kHz
    expect(last100.length).toBe(1600)
    expect([last100[0], last100[1], last100.at(-1)]).toEqual([1344, 1347, 6141])
    expect(svc.getBuffer(60_000).length).toBe(2048) // no more than it has
  })

  it('resamples 44.1 kHz by interpolating between samples', async () => {
    FakeAudioContext.rate = 44100
    await connect()
    hear(ramp(0))
    const out = svc.getFullBuffer()
    expect(out.length).toBe(Math.floor(2048 / (44100 / 16000)))
    expect(out[1]).toBeCloseTo(2.75625, 4) // between samples 2 and 3 of the ramp
    expect(out[100]).toBeCloseTo(275.625, 3)
  })

  it('keeps at most ten seconds for a tap nobody reads', async () => {
    await connect()
    svc.startTap()
    for (let i = 0; i < 100; i++) hear(level(0)) // 12.8 s
    const n = svc.takeTap().length
    expect(n).toBeLessThanOrEqual(160_000)
    expect(n).toBeGreaterThan(160_000 - 2048)
  })

  it('reads the level from the analyser, and 0 before it is connected', async () => {
    expect(svc.getCurrentLevel()).toBe(0)
    await connect()
    expect(svc.getCurrentLevel()).toBeCloseTo(0.5)
  })
})

describe('voice activity', () => {
  it('starts on speech, and ends once the silence has lasted', async () => {
    await connect({ vadThreshold: 0.01, vadSilenceDuration: 500 })
    const seen: boolean[] = []
    svc.onVadChange((s) => seen.push(s.speaking))
    hear(level(0.001), 0) // the room
    hear(level(0.2), 10)
    expect(svc.isVoiceActive()).toBe(true)
    expect(svc.getVadState().speechStartTime).toBe(10)
    hear(level(0.001), 100)
    hear(level(0.001), 550) // 450 ms quiet: a pause, not the end
    expect(svc.isVoiceActive()).toBe(true)
    hear(level(0.2), 560) // speaking again restarts the count
    hear(level(0.001), 600)
    hear(level(0.001), 1050)
    expect(svc.isVoiceActive()).toBe(true)
    hear(level(0.001), 1101)
    expect(svc.isVoiceActive()).toBe(false)
    expect(seen).toEqual([true, false])
  })

  it('takes a steady hum above the threshold for the room, not for endless speech', async () => {
    await connect({ vadThreshold: 0.01 })
    for (let t = 0; t < 20; t++) hear(level(0.05), t * 100)
    expect(svc.isVoiceActive()).toBe(false)
    expect(svc.effectiveVadThreshold()).toBeGreaterThan(0.1)
    hear(level(0.5), 2100) // a voice over the hum
    expect(svc.isVoiceActive()).toBe(true)
  })

  it('a listener that throws does not stop the others, and one can stop listening', async () => {
    await connect()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const second = vi.fn()
    svc.onVadChange(() => {
      throw new Error('boom')
    })
    const stop = svc.onVadChange(second)
    hear(level(0.001), 0)
    hear(level(0.3), 10)
    expect(second).toHaveBeenCalledTimes(1)
    stop()
    hear(level(0.001), 20)
    hear(level(0.001), 1000)
    expect(second).toHaveBeenCalledTimes(1)
  })
})

describe('letting go', () => {
  it('disconnect frees the graph, the context and the microphone, and forgets what it heard', async () => {
    const mic = new FakeMediaStream()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => mic) } })
    await svc.connectMicrophone()
    const c = ctx()
    const heard = vi.fn()
    svc.onVadChange(heard)
    hear(level(0.001), 0)
    hear(level(0.3), 10)
    expect(svc.connected).toBe(true)
    heard.mockClear()

    svc.disconnect()
    expect(mic.track.stop).toHaveBeenCalled()
    expect(c.close).toHaveBeenCalled()
    expect(c.processor.onaudioprocess).toBe(null)
    expect(c.processor.disconnect).toHaveBeenCalled()
    expect(svc.connected).toBe(false)
    expect(svc.getFullBuffer().length).toBe(0)
    expect(svc.isVoiceActive()).toBe(false)
    expect(svc.getCurrentLevel()).toBe(0)
    await connect()
    hear(level(0.001), 2000)
    hear(level(0.3), 2010)
    expect(heard).not.toHaveBeenCalled() // listeners went with the old connection
  })

  it('connecting again closes the context it had', async () => {
    await connect()
    const first = ctx()
    await connect()
    expect(first.close).toHaveBeenCalled()
    expect(FakeAudioContext.made).toHaveLength(2)
  })
})
