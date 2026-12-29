/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): EEG Classify
 * fed synthetic EEG a block a frame, recording takes, training (with and without cross-validation,
 * each band set, notch and window), the band set keys every object has, saved models good and
 * broken, and readers that change under it. The node test covers a model trained, saved and used.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { biosignal } from '@latch/engine-ts/nodes/ai/eeg-classify'

const FS = 256
const CH = ['TP9', 'AF7', 'AF8', 'TP10']
/** Samples a block: a quarter second, so a 3 s take is 12 frames. */
const N = 64

/**
 * Seeded EEG (node.test.ts's): state 0 strong 10 Hz alpha, state 1 strong 20 Hz beta, over noise.
 * A `contrast` below 1 brings the states together, so held-out takes are sometimes wrong.
 */
function eeg(seed: number, channels = CH.length, contrast = 1) {
  let s = seed >>> 0
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
  let t = 0
  return (state: number, n = N, fs = FS): Float32Array[] => {
    const out = Array.from({ length: channels }, () => new Float32Array(n))
    for (let i = 0; i < n; i++, t++) {
      const time = t / fs
      const a = (state === 0 ? 3 + 17 * contrast : 3) * Math.sin(2 * Math.PI * 10 * time)
      const b = (state === 1 ? 2 + 10 * contrast : 2) * Math.sin(2 * Math.PI * 20 * time)
      out.forEach((ch, c) => { ch[i] = (c % 3 === 0 ? a : a * 0.4) + (c % 3 ? b : b * 0.5) + 8 * rand() })
    }
    return out
  }
}

const block = (data: Float32Array[], fs = FS, channels: unknown[] = CH) => ({ kind: 'eeg', fs, channels, data })

/** A story's frames: each a block of `state` from `gen`, on `controls`, with `inputs` added. */
function frames(gen: ReturnType<typeof eeg>, state: number, count: number, controls: Record<string, unknown>, inputs: Record<string, unknown> = {}): Step[] {
  return Array.from({ length: count }, (_, i) => ({ inputs: { eeg: block(gen(state)), ...(i === 0 ? inputs : {}) }, controls }))
}

/** A take of `state` on `controls`: Record pressed, then 12 frames (3 s), and one to spare. */
const take = (gen: ReturnType<typeof eeg>, state: number, controls: Record<string, unknown>): Step[] =>
  frames(gen, state, 14, controls, { [state === 0 ? 'recordA' : 'recordB']: true })

/** Train pressed, then the frame that trains. */
const train = (gen: ReturnType<typeof eeg>, controls: Record<string, unknown>): Step[] => frames(gen, 1, 2, controls, { train: true })

const base = { nameA: 'Eyes closed', nameB: 'Eyes open', takeSec: 3 }

/** A 4×4 identity, a band's projector in a hand-made model. */
const EYE = Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1 : 0))

/**
 * A model saved by hand in the export's layout: 4 channels, 2 bands, 2 classes, 20 features; each
 * band's projector the identity, small weights. Any values in that layout load and predict.
 */
function handModel(over: Record<string, unknown> = {}, model: Record<string, unknown> = {}) {
  const d = 20
  const w = Array.from({ length: 2 * d }, (_, i) => ((i * 7) % 11) / 40 - 0.12)
  const values = [4, 2, 2, d, ...EYE, ...EYE, ...w, 0.1, -0.1, ...new Array<number>(d).fill(0), ...new Array<number>(d).fill(3)]
  return {
    model: { kind: 'hackbuild-biosignal-riemann', version: 1, bands: [{ lo: 8, hi: 12 }, { lo: 13, hi: 30 }], fs: FS, shrink: 0.08, notch: 0, values, ...model },
    windowSec: 1, bandSet: 'alpha-beta', accuracy: 0.9, trainedAt: 5, ...over,
  }
}

export default defineVectors({
  // The core loaded before the first frame, as a running flow has it and native always does.
  prepare: () => biosignal.load(),
  net: [
    // Two takes each, alternating; Train with one each (no accuracy), then with two (folds).
    (() => {
      const g = eeg(1)
      return [
        ...frames(g, 0, 2, base),
        ...take(g, 0, base), ...take(g, 1, base),
        ...train(g, base),
        ...take(g, 0, base), ...take(g, 1, base),
        ...train(g, base),
        ...frames(g, 0, 3, base),
      ]
    })(),
    // Each band set, mains filter and window; then a band set key every object has: one whose
    // length is 0 (no bands), one that's a function of one argument (forEach isn't one), the
    // prototype itself; with three takes of one state, folds of three.
    (() => {
      const g = eeg(2)
      const c = (o: Record<string, unknown>) => ({ ...base, ...o })
      return [
        ...frames(g, 0, 1, base),
        ...take(g, 0, base), ...take(g, 1, base), ...take(g, 0, base), ...take(g, 1, base), ...take(g, 0, base),
        ...train(g, c({ bandSet: 'motor', notch: 50, windowSec: 0.5 })),
        ...train(g, c({ bandSet: 'theta-alpha-beta', notch: 60, windowSec: 2 })),
        ...train(g, c({ bandSet: 'alpha-beta', notch: 7, windowSec: '2' })),
        ...train(g, c({ bandSet: 'toString' })),
        ...train(g, c({ bandSet: 'constructor' })),
        ...train(g, c({ bandSet: '__proto__' })),
        ...train(g, c({ bandSet: 'nope', notch: -0, windowSec: 0.25 })),
      ]
    })(),
    // One take each: training without folds fails earlier for a band set without bands.
    (() => {
      const g = eeg(3)
      return [...take(g, 0, base), ...take(g, 1, base), ...train(g, { ...base, bandSet: 'valueOf' }), ...train(g, { ...base, bandSet: 'hasOwnProperty' })]
    })(),
    // Train refused: no takes; while recording; after Clear. Record without a reader.
    (() => {
      const g = eeg(4)
      return [
        { inputs: { recordA: true }, controls: base },
        ...frames(g, 0, 2, base),
        ...train(g, base),
        ...frames(g, 0, 3, base, { recordA: true }),
        ...train(g, base),
        ...frames(g, 0, 12, base),
        ...frames(g, 1, 2, base, { clear: true }),
        ...train(g, { ...base, nameA: '', nameB: '' }),
        ...frames(g, 0, 8, { ...base, nameA: '', takeSec: 100 }, { recordB: true }),
      ]
    })(),
    // A slow reader (64 Hz, two channels) with long takes: more windows than Train uses (spread
    // out), and three takes of each state, three folds; states close enough that folds disagree.
    (() => {
      const g = eeg(14, 2, 0.02)
      const c = { ...base, takeSec: 30, windowSec: 0.5 }
      const slow = (state: number, count: number, inputs: Record<string, unknown> = {}): Step[] =>
        Array.from({ length: count }, (_, i) => ({ inputs: { eeg: block(g(state, 256, 64), 64, ['C3', 'C4']), ...(i === 0 ? inputs : {}) }, controls: c }))
      const t = (state: number) => slow(state, 9, { [state === 0 ? 'recordA' : 'recordB']: true })
      return [...t(0), ...t(1), ...t(0), ...t(1), ...t(0), ...t(1), ...slow(1, 2, { train: true })]
    })(),
    // A saved model predicting, a prediction each new eighth of a second; a new trainedAt loads it
    // again; a reader at another rate, then with three channels, then the model's channels again.
    (() => {
      const g = eeg(5)
      const g3 = eeg(6, 3)
      const m = { ...base, model: handModel() }
      return [
        ...frames(g, 0, 6, m),
        ...frames(g, 1, 6, m),
        ...frames(g, 1, 3, { ...base, model: handModel({ trainedAt: 'x', accuracy: 'high' }) }),
        ...frames(g, 1, 3, { ...base, model: handModel({ trainedAt: 0, accuracy: null }) }),
        ...Array.from({ length: 3 }, () => ({ inputs: { eeg: block(g(0, 32, 128), 128) }, controls: m })),
        ...Array.from({ length: 6 }, () => ({ inputs: { eeg: block(g3(0), FS, ['a', 'b', 'c']) }, controls: m })),
        ...frames(g, 0, 6, m),
        // Exactly a hop (a new answer), under one (the last), one again in two blocks.
        ...[32, 16, 16, 32].map((n) => ({ inputs: { eeg: block(g(0, n)) }, controls: m })),
        { inputs: { eeg: block(g(0, 0)) }, controls: m },
        { inputs: { eeg: null }, controls: m },
        { inputs: {}, controls: m },
      ]
    })(),
    // A saved model's values and fields as a file might hold them: each loads or says why not,
    // six seconds apart so the last one's message has gone.
    (() => {
      const g = eeg(7)
      const broken: Array<Record<string, unknown>> = [
        { version: 2 },
        { values: null },
        { values: 'abc' },
        { values: { length: 5, 0: 4 } },
        { values: 7 },
        { values: [4, 2, 2, 21] },
        { values: [4, 2, 1, 20] },
        { values: [4, 2, 2, 20, 1, 2, 3] },
        { values: [4, 2, 2] },
        { bands: undefined },
        { bands: [{ lo: 8, hi: 12 }] },
        // 65536 channels pass the header; in the core's 32 bits the layout then needs 131078 values.
        { values: [65536, 1, 2, 2147516416, 0, 0, 0, 0, 0, 0], bands: [{ lo: 8, hi: 12 }] },
        { fs: '256' },
        { shrink: 'x', notch: [50] },
        { bands: [{ lo: '8', hi: [12] }, 5] },
        // One class, laid out in full; one channel, its values a string of digits.
        { values: [4, 2, 1, 20, ...new Array<number>(93).fill(0.5)] },
        { values: '1222110123000011' },
        // Everything 0: a spread of 0 to divide by.
        { values: [4, 2, 2, 20, ...new Array<number>(114).fill(0)] },
        // Weights and offsets 0: both states equally likely.
        { values: [4, 2, 2, 20, ...EYE, ...EYE, ...new Array<number>(62).fill(0), ...new Array<number>(20).fill(3)] },
      ]
      return broken.flatMap((model, i) =>
        frames(g, i % 2, 6, { ...base, model: handModel({ trainedAt: 100 + i }, model) }).map((s, j) => ({ ...s, t: 1 + 6 * i + 0.1 * j })))
    })(),
    // A band list that's a string of the right length loads, and fails to filter.
    (() => {
      const g = eeg(8)
      return frames(g, 0, 6, { ...base, model: handModel({}, { bands: 'ab' }) })
    })(),
    // A band entry of null fails as it's read.
    (() => {
      const g = eeg(9)
      return frames(g, 0, 6, { ...base, model: handModel({}, { bands: [{ lo: 8, hi: 12 }, null] }) })
    })(),
    // A saved window too short for one sample: an empty window's covariance.
    (() => {
      const g = eeg(10)
      return frames(g, 0, 4, { ...base, model: handModel({ windowSec: 1e-9 }) })
    })(),
    // A take of 3.3 s: 844.8 samples, rounded.
    (() => {
      const g = eeg(15)
      return [...frames(g, 0, 15, { ...base, takeSec: 3.3 }, { recordA: true }), ...frames(g, 1, 2, base)]
    })(),
    // A message shows for five seconds.
    (() => {
      const g = eeg(16)
      return [
        { inputs: { recordA: true }, controls: base, t: 1 },
        { inputs: { eeg: block(g(0)) }, controls: base, t: 5.5 },
        { inputs: { eeg: block(g(0)) }, controls: base, t: 5.99 },
        { inputs: { eeg: block(g(0)) }, controls: base, t: 6.01 },
      ]
    })(),
    // A reader at an endless rate: its window can't be held.
    [{ inputs: { eeg: block(eeg(17)(0), Infinity) }, controls: base }],
    // A saved window longer than any typed array can be.
    [{ inputs: { eeg: block(eeg(18)(0)) }, controls: { ...base, model: handModel({ windowSec: 1e15 }) } }],
    // A saved window too long for any array.
    [{ inputs: { eeg: block(eeg(11)(0)) }, controls: { ...base, model: handModel({ windowSec: Infinity }) } }],
    // Readers that change: another rate mid-take (the takes go), a block without samples, then
    // three channels whose names join as the four did (so nothing restarts): their take can't be
    // put together for four.
    (() => {
      const g = eeg(12)
      const g3 = eeg(13, 3)
      return [
        ...take(g, 0, base),
        ...frames(g, 1, 3, base, { recordB: true }),
        ...Array.from({ length: 2 }, () => ({ inputs: { eeg: block(g(1, 48, 192), 192) }, controls: base })),
        { inputs: { eeg: block(g(1, 0)) }, controls: base },
        ...frames(g, 1, 3, base),
        { inputs: { eeg: block(g3(0), FS, [['TP9', 'AF7'], 'AF8', 'TP10']), recordA: true }, controls: base },
        ...Array.from({ length: 14 }, () => ({ inputs: { eeg: block(g3(0), FS, ['TP9,AF7', 'AF8', 'TP10']) }, controls: base })),
      ]
    })(),
  ],
})
