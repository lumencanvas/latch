/**
 * Pitch Detect on real signals: the analyser stand-in hands the node a sine, noise or silence, so
 * its own autocorrelation does the work.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const RATE = 48000
const h = vi.hoisted(() => ({
  signal: ((_i: number) => 0) as (i: number) => number,
  analysers: [] as Array<{ disconnect: ReturnType<typeof vi.fn> }>,
}))
vi.mock('tone', () => ({
  getContext: () => ({
    rawContext: {
      sampleRate: 48000,
      createAnalyser: () => {
        const a = {
          fftSize: 0,
          getFloatTimeDomainData: (b: Float32Array) => {
            for (let i = 0; i < b.length; i++) b[i] = h.signal(i)
          },
          disconnect: vi.fn(),
        }
        h.analysers.push(a)
        return a
      },
    },
  }),
}))

import spec from '@latch/engine-ts/nodes/audio/pitch-detect'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const sine =
  (hz: number, amp = 0.5) =>
  (i: number) =>
    amp * Math.sin((2 * Math.PI * hz * i) / RATE)
function noise(amp: number) {
  let s = 12345
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return amp * ((s / 0x7fffffff) * 2 - 1)
  }
}
const src = { connect: vi.fn(), disconnect: vi.fn() }
const hear = (signal: (i: number) => number, controls: Record<string, unknown> = {}) => {
  h.signal = signal
  return runNode(spec, { nodeId: 'pd', inputs: { audio: src }, controls, deltaTime: 1 / 60 })
}

beforeEach(() => {
  resetNodeState()
  h.analysers = []
  src.connect.mockClear()
  src.disconnect.mockClear()
})

describe('pitch-detect (Pitch Detect)', () => {
  it.each([
    [110, 'A', 2, 45],
    [220, 'A', 3, 57],
    [261.63, 'C', 4, 60],
    [440, 'A', 4, 69],
    [880, 'A', 5, 81],
  ])('names a %f Hz tone %s%i', async (hz, note, octave, midi) => {
    const out = await hear(sine(hz))
    expect(Math.abs((out.get('frequency') as number) / hz - 1)).toBeLessThan(0.01)
    expect([out.get('note'), out.get('octave'), out.get('midi')]).toEqual([note, octave, midi])
  })

  it('names every semitone from C2 to B6, within a few cents', async () => {
    const wrong: string[] = []
    for (let midi = 36; midi <= 95; midi++) {
      const hz = 440 * 2 ** ((midi - 69) / 12)
      const out = await hear(sine(hz))
      const cents = 1200 * Math.log2((out.get('frequency') as number) / hz)
      if (out.get('midi') !== midi || Math.abs(cents) > 5)
        wrong.push(`${midi}: ${out.get('midi')} ${cents.toFixed(1)}c`)
    }
    expect(wrong).toEqual([])
  })

  it('names a sawtooth (all the harmonics) by its fundamental, not an octave off', async () => {
    const saw = (hz: number) => (i: number) => 0.4 * (((hz * i) / RATE) % 1) - 0.2
    for (const [hz, midi] of [
      [110, 45],
      [196, 55],
      [440, 69],
    ]) {
      expect((await hear(saw(hz))).get('midi')).toBe(midi)
    }
  })

  it('is sure of a clean tone however quiet, and unsure of noise however loud', async () => {
    expect(await hear(sine(440, 0.03)).then((o) => o.get('confidence'))).toBeGreaterThan(0.9)
    expect(await hear(sine(440, 0.9)).then((o) => o.get('confidence'))).toBeGreaterThan(0.9)
    expect(await hear(noise(0.8)).then((o) => o.get('confidence'))).toBeLessThan(0.3)
  })

  it('holds the last pitch through a short gap, then says there is none', async () => {
    await hear(sine(440))
    const gap = await hear(() => 0) // one silent frame: a breath, a dropout
    expect([gap.get('note'), gap.get('midi')]).toEqual(['A', 69])
    let out = gap
    for (let f = 0; f < 30; f++) out = await hear(() => 0) // half a second of silence
    expect([out.get('frequency'), out.get('note'), out.get('octave'), out.get('midi')]).toEqual([
      0,
      '',
      0,
      0,
    ])
    expect(out.get('confidence')).toBe(0)
    await hear(sine(220)) // a new note gets its own hold
    expect((await hear(() => 0)).get('midi')).toBe(57)
  })

  it('never walks down the scale while it is silent', async () => {
    await hear(sine(440))
    const notes = new Set<unknown>()
    for (let f = 0; f < 600; f++) notes.add((await hear(() => 0)).get('note'))
    expect([...notes].every((n) => n === 'A' || n === '')).toBe(true)
  })

  it('looks only between Min and Max Freq', async () => {
    const out = await hear(sine(110), { minFreq: 200, maxFreq: 2000 })
    expect(out.get('note')).not.toBe('A') // 110 Hz is below the range: not reported as A2
    expect(out.get('octave')).not.toBe(2)
    // just above Max Freq, where the period isn't a whole number of samples
    expect((await hear(sine(1714), { maxFreq: 1700 })).get('frequency')).toBe(0)
  })

  it('takes hiss too quiet to be a note for silence', async () => {
    const out = await hear(noise(0.01))
    expect([out.get('frequency'), out.get('note'), out.get('confidence')]).toEqual([0, '', 0])
  })

  it('outputs nothing with no audio, and on Stop lets go of its analyser', async () => {
    const none = await runNode(spec, { nodeId: 'none' })
    expect([none.get('frequency'), none.get('note'), none.get('midi')]).toEqual([0, '', 0])
    await hear(sine(440))
    expect(src.connect).toHaveBeenCalledWith(h.analysers[0])
    resetNodeState()
    expect(src.disconnect).toHaveBeenCalledWith(h.analysers[0])
    expect(h.analysers[0].disconnect).toHaveBeenCalled()
  })
})
