/**
 * Beat Detect against a stand-in FFT whose dB values each test sets, as Chrome's analyser reports
 * them: around -30 dB for a kick, very low (down to -Infinity) for silence.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ db: -60, ffts: [] as Array<{ disposed: boolean }> }))
vi.mock('tone', () => ({
  FFT: class {
    disposed = false
    connect = vi.fn()
    disconnect = vi.fn()
    constructor() {
      h.ffts.push(this)
    }
    getValue() {
      return new Float32Array(256).fill(h.db)
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/audio/beat-detect'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 0
const src = { connect: vi.fn(), disconnect: vi.fn() }
/** One frame 1/60 s on, hearing `db` across the bass bins. */
const frame = async (db: number, controls: Record<string, unknown> = {}) => {
  now += 1000 / 60
  h.db = db
  return runNode(spec, { nodeId: 'bd', inputs: { audio: src }, controls })
}
/** A four-on-the-floor bar at `bpm`: a kick (-20 dB) on each beat over a -60 dB bed. */
async function play(bpm: number, beats: number, controls: Record<string, unknown> = {}) {
  const fired: number[] = []
  const frames = Math.round((beats * 60 * 60) / bpm)
  const every = (60 * 60) / bpm
  for (let f = 0; f < frames; f++) {
    const out = await frame(f % every < 1 ? -20 : -60, controls)
    if (out.get('beat') === true) fired.push(f)
  }
  return fired
}

beforeEach(() => {
  resetNodeState()
  h.ffts = []
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => vi.restoreAllMocks())

describe('beat-detect (Beat Detect)', () => {
  it('fires on each kick and reads the tempo', async () => {
    const fired = await play(120, 8)
    expect(fired.length).toBeGreaterThanOrEqual(7)
    const out = await frame(-60)
    expect(out.get('bpm')).toBe(120)
  })

  it('ignores a second hit within Min Interval (a flam is one beat)', async () => {
    for (let f = 0; f < 30; f++) await frame(-60)
    const hits = [-20, -60, -60, -10, -60] // a louder hit 50 ms after the first
    const fired: boolean[] = []
    for (const db of hits) fired.push((await frame(db)).get('beat') === true)
    expect(fired).toEqual([true, false, false, false, false])
  })

  it('keeps the tempo between 60 and 200 BPM, halving or doubling it', async () => {
    await play(240, 8, { minInterval: 100 })
    expect((await frame(-60, { minInterval: 100 })).get('bpm')).toBe(120)
    resetNodeState()
    await play(40, 4)
    expect((await frame(-60)).get('bpm')).toBe(80)
  })

  it('takes energy from loudness: silence is none, however low the analyser reads it', async () => {
    const loud = (await frame(-20)).get('energy') as number
    const quiet = (await frame(-60)).get('energy') as number
    expect(loud).toBeGreaterThan(quiet)
    for (const db of [-100, -200, -400, -Infinity]) expect((await frame(db)).get('energy')).toBe(0)
  })

  it('does not fire while the music fades to silence', async () => {
    await play(120, 4)
    let fired = 0
    for (const db of [-80, -120, -200, -300, -500, -Infinity, -Infinity, -Infinity]) {
      if ((await frame(db)).get('beat') === true) fired++
      now += 300 // past Min Interval each time
    }
    expect(fired).toBe(0)
  })

  it('finds the beat again after a silence', async () => {
    await play(120, 4)
    for (let f = 0; f < 120; f++) await frame(-Infinity)
    expect((await play(120, 8)).length).toBeGreaterThanOrEqual(7)
  })

  it('a pause in the music does not drag the tempo down', async () => {
    await play(120, 6)
    for (let f = 0; f < 600; f++) await frame(-Infinity) // ten seconds of silence
    await play(120, 3)
    expect((await frame(-60)).get('bpm')).toBe(120)
  })

  it('outputs nothing without audio, and frees its analyser on Stop', async () => {
    const out = await runNode(spec, { nodeId: 'none' })
    expect([out.get('beat'), out.get('bpm'), out.get('energy')]).toEqual([false, 0, 0])
    await frame(-60)
    expect(src.connect).toHaveBeenCalledWith(h.ffts[0])
    resetNodeState()
    expect(h.ffts[0].disposed).toBe(true)
  })
})
