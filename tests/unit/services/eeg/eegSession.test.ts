import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'fs'
import { loadBiosignal, type Biosignal } from '@hackbuild/biosignal'
import { EegSession, BAND_SETS, MAX_WINDOWS } from '@latch/engine-ts/services/eeg/eegSession'
import type { EegBlock } from '@latch/engine-ts/services/eeg/eegBlock'

const FS = 256
const CH = ['TP9', 'AF7', 'AF8', 'TP10']
let bs: Biosignal

beforeAll(async () => {
  bs = await loadBiosignal({ bytes: readFileSync('node_modules/@hackbuild/biosignal/wasm/biosignal.wasm') })
})

/** A seeded generator: state 0 carries 10 Hz alpha, state 1 carries 20 Hz beta, both over noise. */
function makeSignal(seed: number) {
  let s = seed >>> 0
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
  let t = 0
  return (state: number, n: number): Float32Array[] => {
    const out = CH.map(() => new Float32Array(n))
    for (let i = 0; i < n; i++, t++) {
      const time = t / FS
      const alpha = state === 0 ? 20 * Math.sin(2 * Math.PI * 10 * time) : 3 * Math.sin(2 * Math.PI * 10 * time)
      const beta = state === 1 ? 12 * Math.sin(2 * Math.PI * 20 * time + 0.5) : 2 * Math.sin(2 * Math.PI * 20 * time + 0.5)
      out.forEach((ch, c) => { ch[i] = (c === 0 || c === 3 ? alpha : alpha * 0.4) + (c === 1 || c === 2 ? beta : beta * 0.5) + 8 * rand() })
    }
    return out
  }
}

/** Feed `seconds` of a state in frame-sized blocks (4–5 samples, like 60 fps). */
function feed(session: EegSession, gen: ReturnType<typeof makeSignal>, state: number, seconds: number, windowSamples: number): number[] {
  const finished: number[] = []
  let left = Math.round(seconds * FS)
  let i = 0
  while (left > 0) {
    const n = Math.min(left, i++ % 3 === 0 ? 5 : 4)
    const block: EegBlock = { kind: 'eeg', fs: FS, channels: CH, data: gen(state, n) }
    const done = session.feed(block, windowSamples)
    if (done !== null) finished.push(done)
    left -= n
  }
  return finished
}

const settings = { windowSec: 1, bands: BAND_SETS['alpha-beta'], notch: 0 }

describe('EegSession', () => {
  it('records takes of the asked length, per class', () => {
    const s = new EegSession()
    const gen = makeSignal(1)
    feed(s, gen, 0, 0.5, FS) // learn the stream first
    s.startRecording(0, 3)
    expect(s.recordingLabel).toBe(0)
    expect(feed(s, gen, 0, 3.5, FS)).toEqual([0])
    expect(s.recordingLabel).toBeNull()
    expect(s.takes).toHaveLength(1)
    expect(s.takes[0].data.map((d) => d.length)).toEqual([768, 768, 768, 768])
    expect(s.seconds(0)).toBe(3)
    expect(s.seconds(1)).toBe(0)
  })

  it('cuts windows half a window apart, one trial per take', () => {
    const s = new EegSession()
    const gen = makeSignal(2)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 2); feed(s, gen, 0, 2, FS)
    s.startRecording(1, 2); feed(s, gen, 1, 2, FS)
    const e = s.epochs(FS)
    expect(e).toHaveLength(6) // (512 - 256) / 128 + 1 = 3 per take
    expect(e.map((x) => x.trial)).toEqual([0, 0, 0, 1, 1, 1])
    expect(e.map((x) => x.label)).toEqual([0, 0, 0, 1, 1, 1])
    expect(e[0].data.length).toBe(4 * FS)
  })

  it('trains, cross-validates by take and predicts the live state', () => {
    const s = new EegSession()
    const gen = makeSignal(3)
    feed(s, gen, 0, 0.2, FS)
    for (let k = 0; k < 3; k++) {
      s.startRecording(0, 6); feed(s, gen, 0, 6, FS)
      s.startRecording(1, 6); feed(s, gen, 1, 6, FS)
    }
    const r = s.train(bs, settings)
    expect(r.windows).toBe(6 * 11)
    expect(r.accuracy).not.toBeNull()
    expect(r.accuracy!).toBeGreaterThan(0.9)

    feed(s, gen, 1, 2, FS)
    const p1 = s.predict(FS, 64)!
    expect(p1[1]).toBeGreaterThan(0.8)
    feed(s, gen, 0, 2, FS)
    const p0 = s.predict(FS, 64)!
    expect(p0[0]).toBeGreaterThan(0.8)
  })

  it('two takes of one state under different names cross-validate near chance', () => {
    const s = new EegSession()
    const gen = makeSignal(9)
    feed(s, gen, 0, 0.2, FS)
    for (let k = 0; k < 3; k++) {
      s.startRecording(0, 6); feed(s, gen, 0, 6, FS)
      s.startRecording(1, 6); feed(s, gen, 0, 6, FS) // same brain state, other label
    }
    expect(s.train(bs, settings).accuracy!).toBeLessThan(0.75)
  })

  it('holds the last result until a hop of new samples arrives', () => {
    const s = new EegSession()
    const gen = makeSignal(4)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 3); feed(s, gen, 0, 3, FS)
    s.startRecording(1, 3); feed(s, gen, 1, 3, FS)
    s.train(bs, settings)
    feed(s, gen, 0, 1, FS)
    const a = s.predict(FS, 64)
    feed(s, gen, 1, 10 / FS, FS)
    expect(s.predict(FS, 64)).toBe(a) // same array: not recomputed
    feed(s, gen, 1, 60 / FS, FS)
    expect(s.predict(FS, 64)).not.toBe(a)
  })

  it('with one take per class there is no accuracy, but a model', () => {
    const s = new EegSession()
    const gen = makeSignal(5)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 3); feed(s, gen, 0, 3, FS)
    s.startRecording(1, 3); feed(s, gen, 1, 3, FS)
    expect(s.train(bs, settings).accuracy).toBeNull()
    expect(s.classifier).not.toBeNull()
  })

  it('refuses to train without both states, or with takes shorter than a window', () => {
    const s = new EegSession()
    const gen = makeSignal(6)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 3); feed(s, gen, 0, 3, FS)
    expect(() => s.train(bs, settings)).toThrow(/each state/)
    s.startRecording(1, 0.5); feed(s, gen, 1, 0.5, FS)
    expect(() => s.train(bs, settings)).toThrow(/longer than the window/)
  })

  it('a saved model loads back and predicts the same', () => {
    const s = new EegSession()
    const gen = makeSignal(7)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 4); feed(s, gen, 0, 4, FS)
    s.startRecording(1, 4); feed(s, gen, 1, 4, FS)
    s.train(bs, settings)
    feed(s, gen, 1, 1, FS)
    const before = [...s.predict(FS, 1)!]
    const json = JSON.parse(JSON.stringify(s.classifier!.toJSON()))
    s.load(bs, json)
    const after = s.predict(FS, 1)!
    after.forEach((p, i) => expect(p).toBeCloseTo(before[i], 6))
  })

  it('a model for other channels gives nothing rather than a wrong answer', () => {
    const s = new EegSession()
    const gen = makeSignal(8)
    feed(s, gen, 0, 0.1, FS)
    s.startRecording(0, 3); feed(s, gen, 0, 3, FS)
    s.startRecording(1, 3); feed(s, gen, 1, 3, FS)
    s.train(bs, settings)
    const two: EegBlock = { kind: 'eeg', fs: FS, channels: ['A', 'B'], data: [new Float32Array(300), new Float32Array(300)] }
    s.feed(two, FS)
    expect(s.takes).toHaveLength(0) // another reader: the old takes don't fit it
    expect(s.predict(FS, 1)).toBeNull()
  })

  it('cross-validates fairly with uneven takes: every fold trains on both states', () => {
    const s = new EegSession()
    const gen = makeSignal(7)
    feed(s, gen, 0, 0.2, FS)
    for (const label of [0, 1, 1, 1, 0, 1, 1, 1]) { s.startRecording(label, 3); feed(s, gen, label, 3, FS) }
    expect([s.takeCount(0), s.takeCount(1)]).toEqual([2, 6])
    const seen: Array<{ trial: number; label: number }[]> = []
    const spy = Object.create(bs) as Biosignal
    spy.crossValidate = (e, ...rest) => {
      seen.push(e.map((x) => ({ trial: x.trial, label: x.label })))
      return bs.crossValidate(e, ...rest)
    }
    const r = s.train(spy, settings)
    // Two folds (the fewer state has two takes), each holding a take of both states.
    const folds = new Set(seen[0].map((x) => x.trial))
    expect([...folds].sort()).toEqual([0, 1])
    for (const f of folds) expect(new Set(seen[0].filter((x) => x.trial === f).map((x) => x.label)).size).toBe(2)
    expect(r.accuracy).toBeGreaterThan(0.9)
  })

  it('spreads windows out on long recordings, so Train stays quick', () => {
    const s = new EegSession()
    const gen = makeSignal(9)
    feed(s, gen, 0, 0.2, FS)
    for (const label of [0, 1, 0, 1, 0, 1]) { s.startRecording(label, 60); feed(s, gen, label, 60, FS) }
    const e = s.epochs(FS / 2)
    expect(e.length).toBeLessThanOrEqual(MAX_WINDOWS + 6) // one partial step per take at most
    expect(e.length).toBeGreaterThan(MAX_WINDOWS / 2)
    const t0 = performance.now()
    const r = s.train(bs, { ...settings, windowSec: 0.5 })
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(r.accuracy).toBeGreaterThan(0.9)
  })
})
